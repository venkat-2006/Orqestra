const { randomBytes } = require('node:crypto');
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { Pool } = require('pg');
const Redis = require('ioredis');
const { testRole } = require('../integration/environment');

const windows = process.platform === 'win32';
const pgBin = process.env.TEST_PG_BIN;
const redisDistro = process.env.TEST_REDIS_WSL_DISTRO;
const redisBin = process.env.TEST_REDIS_BIN || 'redis-server';
const isolatedEnv = { ...process.env };
for (const name of Object.keys(isolatedEnv)) {
  if (/^PG/i.test(name)) delete isolatedEnv[name];
}

function pgTool(name) {
  return pgBin ? path.join(pgBin, name + (windows ? '.exe' : '')) : name;
}

function runTool(name, args) {
  const result = spawnSync(pgTool(name), args, {
    env: isolatedEnv, stdio: 'ignore', windowsHide: true, timeout: 30000
  });
  if (result.status !== 0) throw new Error(name + ' failed in the disposable PostgreSQL cluster');
}

async function freePort() {
  const server = net.createServer();
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const { port } = server.address();
  await new Promise(resolve => server.close(resolve));
  return port;
}

async function waitUntilReady(child, probe, name) {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline && child.pid && child.exitCode === null) {
    try {
      await probe();
      return;
    } catch {
      await delay(200);
    }
  }
  throw new Error(name + ' did not become ready in the disposable test environment');
}

function postgresPool(connectionString) {
  return new Pool({ connectionString, connectionTimeoutMillis: 750, statement_timeout: 5000 });
}

function redisClient(port, password) {
  const client = new Redis({
    host: '127.0.0.1', port, password, lazyConnect: true,
    connectTimeout: 500, maxRetriesPerRequest: 0, retryStrategy: () => null
  });
  client.on('error', () => {});
  return client;
}

async function main() {
  const pgPort = await freePort();
  let redisPort = await freePort();
  while (redisPort === pgPort) redisPort = await freePort();
  const tmp = fs.realpathSync(os.tmpdir());
  const dir = fs.mkdtempSync(path.join(tmp, 'orqestra-integration-'));
  const cluster = path.join(dir, 'pg');
  const id = randomBytes(8).toString('hex');
  const password = randomBytes(24).toString('hex');
  const redisPassword = randomBytes(24).toString('hex');
  const database = 'orqestra_test_' + id;
  const username = testRole(id);
  const adminUrl = new URL('postgresql://127.0.0.1/postgres');
  adminUrl.port = String(pgPort);
  adminUrl.username = username;
  adminUrl.password = password;
  const testUrl = new URL(adminUrl);
  testUrl.pathname = '/' + database;
  let postgres;
  let redis;
  let tests;
  const interrupted = () => {
    if (tests) tests.kill();
    else {
      postgres?.kill();
      redis?.kill();
    }
  };
  process.once('SIGINT', interrupted);
  process.once('SIGTERM', interrupted);

  try {
    const pwFile = path.join(dir, 'password');
    fs.writeFileSync(pwFile, password + '\n', { mode: 0o600 });
    runTool('initdb', ['-D', cluster, '-U', username, '--auth=scram-sha-256',
      '--no-locale', '--encoding=UTF8', '--pwfile=' + pwFile]);
    fs.unlinkSync(pwFile);

    postgres = spawn(pgTool('postgres'), ['-D', cluster, '-h', '127.0.0.1', '-p', String(pgPort)], {
      env: isolatedEnv, cwd: dir, windowsHide: true, stdio: 'ignore'
    });
    postgres.on('error', () => {});
    const admin = postgresPool(adminUrl.href);
    try {
      await waitUntilReady(postgres, () => admin.query('SELECT 1'), 'PostgreSQL');
      // This identifier is composed solely of a fixed prefix and random hex.
      await admin.query('CREATE DATABASE ' + database);
    } finally {
      await admin.end();
    }

    const command = redisDistro ? 'wsl.exe' : redisBin;
    const args = redisDistro ? ['-d', redisDistro, '--exec', 'redis-server', '-'] : ['-'];
    redis = spawn(command, args, { env: isolatedEnv, cwd: dir, windowsHide: true, stdio: ['pipe','ignore','ignore'] });
    redis.on('error', () => {});
    redis.stdin.on('error', () => {});
    redis.stdin.end('bind 127.0.0.1\nprotected-mode yes\ndaemonize no\nsave ""\nappendonly no\n' +
      'port ' + redisPort + '\nrequirepass ' + redisPassword + '\ndbfilename ' + database + '.rdb\n');

    await waitUntilReady(redis, async () => {
      const client = redisClient(redisPort, redisPassword);
      try {
        await client.connect();
        await client.ping();
      } finally {
        client.disconnect();
      }
    }, 'Redis');

    const testFiles = ['security.test.js', 'migrations.test.js', 'redis.test.js', 'dispatch.test.js',
      'checkpoint.test.js', 'retries.test.js', 'deadletter.test.js', 'reconcile-stress.test.js', 'rollout.test.js']
      .map(file => path.join(__dirname, '../integration', file));
    // The temporary working directory also keeps dotenv away from the application's .env.
    tests = spawn(process.execPath, ['--test', ...testFiles], {
      cwd: dir, windowsHide: true, stdio: 'inherit',
      env: {
        ...isolatedEnv,
        DATABASE_URL: testUrl.href,
        ORQESTRA_TEST_DATABASE_URL: testUrl.href,
        MIGRATION_DATABASE_URL: '',
        JWT_SECRET: randomBytes(32).toString('hex'),
        LOG_LEVEL: 'silent',
        HTTP_ALLOWED_ORIGINS: '',
        ORQESTRA_TEST_ID: id,
        ORQESTRA_TEST_REDIS_PORT: String(redisPort),
        ORQESTRA_TEST_REDIS_PASSWORD: redisPassword
      }
    });
    const code = await new Promise((resolve, reject) => {
      tests.once('error', reject);
      tests.once('exit', resolve);
    });
    if (code !== 0) process.exitCode = 1;
  } finally {
    if (redis) {
      const client = redisClient(redisPort, redisPassword);
      try {
        // Only the disposable server has this random password.
        await client.connect();
        const exited = redis.exitCode === null
          ? new Promise(resolve => redis.once('exit', resolve))
          : Promise.resolve();
        await client.shutdown('NOSAVE').catch(() => {});
        await Promise.race([exited, delay(2000)]);
      } catch {
        // The test server may have exited before accepting connections.
      } finally {
        client.disconnect();
        if (redis.exitCode === null) redis.kill();
      }
    }
    try {
      if (postgres && postgres.exitCode === null && fs.existsSync(path.join(cluster, 'postmaster.pid'))) {
        const pid = fs.readFileSync(path.join(cluster, 'postmaster.pid'), 'utf8').split('\n')[0].trim();
        if (Number(pid) !== postgres.pid) throw new Error('Unexpected disposable PostgreSQL PID');
        runTool('pg_ctl', ['stop', '-w', '-t', '15', '-m', 'fast', '-D', cluster]);
      }
    } finally {
      process.removeListener('SIGINT', interrupted);
      process.removeListener('SIGTERM', interrupted);
      const resolved = fs.realpathSync(dir);
      if (path.dirname(resolved) !== tmp || !path.basename(resolved).startsWith('orqestra-integration-')) {
        throw new Error('Unexpected disposable test directory');
      }
      if (fs.existsSync(path.join(cluster, 'postmaster.pid'))) {
        throw new Error('Disposable PostgreSQL cluster was left in place because shutdown was not confirmed');
      }
      fs.rmSync(resolved, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
  }
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
