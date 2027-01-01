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
  // Native initdb syncs the disposable cluster to disk. Windows security
  // scanning can make this slower than subsequent PostgreSQL commands.
  const timeout = windows && name === 'initdb' ? 90000 : 30000;
  const result = spawnSync(pgTool(name), args, {
    env: isolatedEnv, stdio: 'ignore', windowsHide: true, timeout
  });
  if (result.status !== 0) {
    const outcome = result.error?.code || result.signal || result.status;
    throw new Error(`${name} failed in the disposable PostgreSQL cluster (${outcome})`);
  }
}

function observeExit(child) {
  return new Promise(resolve => {
    child.once('error', error => resolve({ error: error.code || 'spawn failure' }));
    child.once('exit', (code, signal) => resolve({ code, signal }));
  });
}

async function confirmExit(exited, name, timeout) {
  const controller = new AbortController();
  try {
    const result = await Promise.race([exited, delay(timeout, null, { signal: controller.signal })]);
    if (!result) throw new Error(`${name} shutdown was not confirmed`);
    if (result.code !== 0) throw new Error(`${name} exited during teardown (${result.error || result.signal || result.code})`);
  } finally {
    controller.abort();
  }
}

async function stopPostgres(child, exited, cluster, port) {
  const marker = path.join(cluster, 'postmaster.pid');
  const started = performance.now();
  if (child.exitCode === null && child.signalCode === null && fs.existsSync(marker)) {
    const [pid, dataDirectory, , serverPort] = fs.readFileSync(marker, 'utf8').split('\n').map(value => value.trim());
    if (Number(pid) !== child.pid || path.resolve(dataDirectory) !== path.resolve(cluster) || Number(serverPort) !== port) {
      throw new Error('Unexpected disposable PostgreSQL identity');
    }
    // Signal only the recorded child. Let Node observe its actual exit before inspecting the marker.
    runTool('pg_ctl', ['stop', '-W', '-m', 'fast', '-D', cluster]);
  }
  exited.then(() => console.log(`Disposable PostgreSQL exited after ${Math.round(performance.now() - started)} ms`));
  // A full restored-schema rehearsal measured 31.6 s in the Windows teardown
  // checkpoint. Keep a bounded wait for a confirmed clean exit and PID-file removal.
  await confirmExit(exited, 'Disposable PostgreSQL', 45000);
  if (fs.existsSync(marker)) throw new Error('Disposable PostgreSQL left its PID marker after exit');
}

async function stopRedis(exited, port, password) {
  const client = redisClient(port, password);
  try {
    await client.connect().catch(() => {});
    // SHUTDOWN normally disconnects without a response. Require the server process to exit successfully.
    if (client.status === 'ready') await client.shutdown('NOSAVE').catch(() => {});
  } finally {
    client.disconnect();
  }
  await confirmExit(exited, 'Disposable Redis', 2000);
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
    connectTimeout: 500, commandTimeout: 2000, maxRetriesPerRequest: 0, retryStrategy: () => null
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
  let postgresExited;
  let redis;
  let redisExited;
  let tests;
  let postgresReady = false;
  let cancelled = false;
  const interrupted = () => {
    if (cancelled) return;
    cancelled = true;
    tests?.kill();
  };
  process.on('SIGINT', interrupted);
  process.on('SIGTERM', interrupted);

  try {
    const pwFile = path.join(dir, 'password');
    fs.writeFileSync(pwFile, password + '\n', { mode: 0o600 });
    runTool('initdb', ['-D', cluster, '-U', username, '--auth=scram-sha-256',
      '--no-locale', '--encoding=UTF8', '--pwfile=' + pwFile]);
    fs.unlinkSync(pwFile);

    // The disposable server is accessed over loopback TCP. Avoid a system
    // socket directory that belongs to the PostgreSQL service on Linux.
    const socketOptions = windows ? [] : ['-c', 'unix_socket_directories='];
    postgres = spawn(pgTool('postgres'), ['-D', cluster, '-h', '127.0.0.1', '-p', String(pgPort), ...socketOptions], {
      env: isolatedEnv, cwd: dir, windowsHide: true, stdio: ['ignore','ignore','pipe']
    });
    require('node:readline').createInterface({ input: postgres.stderr }).on('line', line => {
      const checkpoint = /checkpoint complete:.*total=([\d.]+) s/.exec(line);
      if (checkpoint) console.log(`Disposable PostgreSQL checkpoint completed in ${checkpoint[1]} seconds`);
      else if (line.includes('received fast shutdown request')) console.log('Disposable PostgreSQL received fast shutdown');
      else if (!postgresReady && /\b(?:FATAL|PANIC|WARNING):/.test(line) &&
        !line.includes('the database system is starting up')) {
        console.error(line.replaceAll(password, '[redacted]').replaceAll(username, '[test role]'));
      }
    });
    postgresExited = observeExit(postgres);
    const admin = postgresPool(adminUrl.href);
    try {
      await waitUntilReady(postgres, () => admin.query('SELECT 1'), 'PostgreSQL');
      postgresReady = true;
      // Database creation copies catalog data and can exceed the readiness
      // probe budget on Windows. Keep that probe and application limits intact.
      if (windows) await admin.query('SET statement_timeout = 30000');
      // This identifier is composed solely of a fixed prefix and random hex.
      await admin.query('CREATE DATABASE ' + database);
    } finally {
      await admin.end();
    }

    const command = redisDistro ? 'wsl.exe' : redisBin;
    const args = redisDistro ? ['-d', redisDistro, '--exec', 'redis-server', '-'] : ['-'];
    redis = spawn(command, args, { env: isolatedEnv, cwd: dir, windowsHide: true, stdio: ['pipe','ignore','ignore'] });
    redisExited = observeExit(redis);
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

    if (cancelled) throw new Error('Isolated integration run interrupted');
    const named = { shutdown: 'shutdown.test.js', browser: 'dashboard-browser.test.js', developer: 'developer.test.js',
      rollout: 'rollout.test.js', quota: 'execution-quota.test.js', integrations: 'developer-integrations.test.js',
      identity: 'identity.test.js', rotation: 'credential-rotation.test.js', alerts: 'alerts.test.js', local: 'local-management.test.js',
      benchmark: 'benchmark.js', monitoring: 'monitoring.test.js', onboarding: 'onboarding.test.js', release: 'release.test.js',
      container: 'container.test.js', recovery: 'host-loss.test.js' };
    const cases = named[process.argv[2]] ? [named[process.argv[2]]] : [
      'security.test.js', 'migrations.test.js', 'redis.test.js', 'dispatch.test.js', 'checkpoint.test.js',
      'retries.test.js', 'deadletter.test.js', 'reconcile-stress.test.js', 'rollout.test.js', 'shutdown.test.js',
      'api-idempotency.test.js', 'api-rate-limit.test.js', 'execution-quota.test.js', 'monitoring.test.js', 'developer.test.js',
      'developer-integrations.test.js', 'identity.test.js', 'credential-rotation.test.js', 'alerts.test.js', 'local-management.test.js',
      'production-limits.test.js'
    ];
    const testFiles = cases.map(file => path.join(__dirname, '../integration', file));
    // The temporary working directory also keeps dotenv away from the application's .env.
    // Test files launch their own processes and concurrent workers. Limit file-level fan-out.
    // Windows runs native PostgreSQL and reaches the disposable Redis through
    // WSL. Serial test files keep those two fixture runtimes from contending.
    const concurrency = windows ? 1 : 3;
    tests = spawn(process.execPath, ['--test', '--test-concurrency=' + concurrency, ...testFiles], {
      cwd: dir, windowsHide: true, stdio: 'inherit',
      env: {
        ...isolatedEnv,
        ORQESTRA_PROFILE: 'test',
        API_SIGNUP_ENABLED: 'true',
        API_TRUST_LOOPBACK_PROXY: 'false',
        REDIS_TLS: 'false',
        DATABASE_URL: testUrl.href,
        ORQESTRA_TEST_DATABASE_URL: testUrl.href,
        MIGRATION_DATABASE_URL: '',
        JWT_SECRET: randomBytes(32).toString('hex'),
        LOG_LEVEL: 'silent',
        OPS_TOKEN: '',
        OPS_RECOVERY_ENABLED: 'false',
        HTTP_ALLOWED_ORIGINS: '',
        REDIS_HOST: '127.0.0.1',
        REDIS_PORT: String(redisPort),
        REDIS_PASSWORD: redisPassword,
        REDIS_PREFIX: 'integration-' + id,
        ORQESTRA_TEST_ID: id,
        ORQESTRA_TEST_REDIS_PORT: String(redisPort),
        ORQESTRA_TEST_REDIS_PASSWORD: redisPassword
      }
    });
    const code = await new Promise((resolve, reject) => {
      tests.once('error', reject);
      tests.once('exit', resolve);
    });
    if (code !== 0 || cancelled) process.exitCode = 1;
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  } finally {
    const outcomes = await Promise.allSettled([
      postgres && stopPostgres(postgres, postgresExited, cluster, pgPort),
      redis && stopRedis(redisExited, redisPort, redisPassword)
    ]);
    process.removeListener('SIGINT', interrupted);
    process.removeListener('SIGTERM', interrupted);
    const failures = outcomes.filter(outcome => outcome.status === 'rejected');
    if (failures.length) {
      for (const { reason } of failures) console.error(reason.message);
      throw new Error('Disposable services require cleanup verification before removing the test directory');
    } else {
      const resolved = fs.realpathSync(dir);
      if (path.dirname(resolved) !== tmp || !path.basename(resolved).startsWith('orqestra-integration-')) {
        throw new Error('Unexpected disposable test directory');
      }
      fs.rmSync(resolved, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
      console.log('Confirmed disposable service exit and removed the test directory');
    }
  }
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
