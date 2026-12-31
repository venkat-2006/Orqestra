const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createHash, randomBytes, randomUUID } = require('node:crypto');
const { execFileSync, spawn } = require('node:child_process');
const { readFile, writeFile, mkdir } = require('node:fs/promises');
const path = require('node:path');
const { parseEnv } = require('node:util');
const Redis = require('ioredis');
const { Queue } = require('bullmq');
const { withDatabase } = require('./environment');
const { allocatePorts, services, waitFor } = require('./process-fixtures');
const { runMigrations } = require('../src/config/migrations');
const { runPgTool } = require('../scripts/pg-tools');
const { OrqestraClient } = require('../sdk');
const { version } = require('../package.json');

const hash = data => createHash('sha256').update(data).digest('hex');
const redisHost = '127.0.0.1';
const redisDistro = process.env.TEST_REDIS_WSL_DISTRO;
const redisCommand = (name, args) => redisDistro ? ['wsl.exe', ['-d', redisDistro, '--exec', name, ...args]] : [name, args];
const nativePath = file => redisDistro ? execFileSync('wsl.exe', ['-d', redisDistro, '--exec', 'wslpath', '-a', file],
  { encoding: 'utf8', windowsHide: true }).trim() : file;
const sealedTables = ['users', 'workflows', 'executions', 'execution_steps', 'execution_outbox', 'api_idempotency',
  'workflow_revisions', 'workflow_credentials', 'orqestra_schema_migrations'];

async function proof(db) {
  const result = {};
  for (const table of sealedTables) {
    const { rows } = await db.query(`SELECT to_jsonb(row) AS data FROM public.${table} row ORDER BY to_jsonb(row)`);
    result[table] = hash(JSON.stringify(rows));
  }
  return result;
}

test('fresh app host restores the verified package, PostgreSQL, Redis RDB and protected vault configuration',
  { timeout: 240000 }, () => withDatabase('hostloss', (source, sourceUrl) =>
    withDatabase('hostrestore', async (restored, restoredUrl) => {
      await runMigrations(source, { apply: true });
      const postgres = new URL(sourceUrl);
      const redisPort = Number(process.env.ORQESTRA_TEST_REDIS_PORT);
      assert.ok(redisPort > 1024 && ![6379, 6380].includes(redisPort));
      const secret = process.env.ORQESTRA_TEST_REDIS_PASSWORD;
      const [api, worker, scheduler, nextApi, nextWorker, nextScheduler, nextRedis] = await allocatePorts(7);
      assert.ok(![6379, 6380, redisPort].includes(nextRedis));
      const root = path.resolve('host-loss');
      await mkdir(root, { mode: 0o700 });
      const archive = path.resolve(__dirname, '../dist/release', 'orqestra-' + version + '.tgz');
      const expected = (await readFile(path.join(path.dirname(archive), 'SHA256SUMS.txt'), 'utf8')).trim().split(/\s+/)[0];
      assert.equal(hash(await readFile(archive)), expected);
      const baseline = path.join(root, 'database.dump');
      const rdb = path.join(root, 'broker.rdb');
      const environment = path.join(root, 'protected.env');
      const prefix = 'hostloss-' + process.env.ORQESTRA_TEST_ID;
      const privateSettings = { ORQESTRA_PROFILE: 'production', JWT_SECRET: randomBytes(32).toString('hex'),
        CREDENTIAL_ENCRYPTION_KEY: randomBytes(32).toString('hex'), REDIS_PASSWORD: secret, REDIS_PREFIX: prefix,
        HTTP_ALLOWED_ORIGINS: 'https://fixture.example.test', SCHEDULER_ENABLED: 'false', DASHBOARD_ENABLED: 'false' };
      await writeFile(environment, Object.entries(privateSettings).map(([key, value]) => key + '=' + value).join('\n'),
        { mode: 0o600, flag: 'wx' });
      const settings = (url, ports) => ({ ...process.env, ...privateSettings, DATABASE_URL: url, REDIS_HOST: redisHost,
        PORT: String(ports[0]), WORKER_HEALTH_PORT: String(ports[1]), SCHEDULER_HEALTH_PORT: String(ports[2]), REDIS_PORT: String(ports[3]) });
      const production = services(settings(sourceUrl, [api, worker, scheduler, redisPort]));
      const sourceBroker = new Queue('workflow-execution', { prefix, connection: { host: redisHost, port: redisPort, password: secret } });
      const host = port => 'http://127.0.0.1:' + port;
      const request = (port, route, options) => fetch(host(port) + route, { ...options, signal: AbortSignal.timeout(5000) });
      const roles = ['workers/executionWorker.js', 'queue/outboxDispatcher.js', 'deadletter/dlqWorker.js',
        'scheduler/schedulerService.js'];
      let broker;
      let brokerClient;
      let recovered;
      try {
        const launched = [production.start('server.js', { API_SIGNUP_ENABLED: 'true' }), ...roles.map(role => production.start(role))];
        await waitFor(() => request(api, '/ready').then(r => r.ok, () => false), 'source fixture ready', 20000, 500);
        const account = await request(api, '/auth/signup', { method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: 'recovery@example.test', password: randomUUID() }) });
        assert.equal(account.status, 200);
        const { token, user } = await account.json();
        const client = new OrqestraClient({ origin: host(api), token });
        const bearer = randomBytes(32).toString('hex');
        const credential = await request(api, '/credentials', { method: 'POST',
          headers: { authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
          body: JSON.stringify({ origin: 'https://fixture.example.test', name: 'Recovery fixture', value: bearer }) });
        assert.equal(credential.status, 201);
        const metadata = await credential.json();
        const { id } = await client.importWorkflow({ format: 'yaml',
          document: await readFile(path.resolve(__dirname, '../examples/log-workflow.yaml'), 'utf8') });
        const options = { idempotencyKey: randomUUID() };
        const { execution_id: execution } = await client.triggerWorkflow(id, options);
        assert.equal((await client.waitForExecution(execution, { deadlineMs: 20000 })).execution.status, 'success');
        const job = () => sourceBroker.getJob('execution-' + execution);
        await waitFor(async () => await (await job())?.getState() === 'completed', 'retained job');
        await waitFor(async () => (await source.query('SELECT count(*)::int AS n FROM execution_outbox WHERE published_at IS NULL')).rows[0].n === 0,
          'frozen outbox');
        const original = await proof(source);
        const originalJob = hash(JSON.stringify((await job()).data));
        runPgTool('pg_dump', ['--format=custom', '--no-password', '--file=' + baseline], postgres);
        const [tool, args] = redisCommand('redis-cli', ['-h', redisHost, '-p', String(redisPort), '--rdb', nativePath(rdb)]);
        if (redisDistro) {
          const [wsl, argv] = redisCommand('sh', ['-c',
            'IFS= read -r REDISCLI_AUTH; export REDISCLI_AUTH; exec redis-cli "$@"', 'sh', ...args.slice(args.indexOf('redis-cli') + 1)]);
          execFileSync(wsl, argv, { input: secret + '\n', stdio: ['pipe', 'ignore', 'ignore'], timeout: 25000, windowsHide: true });
        } else {
          execFileSync(tool, args, { env: { ...process.env, REDISCLI_AUTH: secret }, stdio: 'ignore', timeout: 25000 });
        }
        const backupHashes = await Promise.all([baseline, rdb, environment].map(async file => hash(await readFile(file))));
        await Promise.all(launched.map(child => production.stop(child, true)));
        const recoveryStart = performance.now();
        const install = path.join(root, 'fresh');
        await mkdir(install);
        execFileSync('tar', ['-xzf', archive, '-C', install], { stdio: 'ignore' });
        const pkg = path.join(install, 'package');
        assert.ok(process.env.npm_execpath, 'Use npm run test:recovery');
        execFileSync(process.execPath, [process.env.npm_execpath, 'ci', '--omit=dev', '--no-audit', '--no-fund'],
          { cwd: pkg, stdio: 'ignore', timeout: 90000, windowsHide: true });
        assert.deepEqual(await Promise.all([baseline, rdb, environment].map(async file => hash(await readFile(file)))), backupHashes);
        const destination = new URL(restoredUrl);
        runPgTool('pg_restore', ['--no-password','--no-owner','--no-privileges','--single-transaction','--exit-on-error',
          '--dbname=' + destination.pathname.slice(1), baseline], destination);
        assert.deepEqual(await proof(restored), original);
        assert.equal((await runMigrations(restored)).pending.length, 0);
        const [server, serverArgs] = redisCommand('redis-server', ['-']);
        broker = spawn(server, serverArgs, { stdio: ['pipe','ignore','ignore'], windowsHide: true });
        broker.stdin.on('error', () => {});
        broker.stdin.end(`bind 127.0.0.1\nport ${nextRedis}\nprotected-mode yes\nrequirepass ${secret}\n` +
          `dir "${nativePath(root)}"\ndbfilename broker.rdb\nsave ""\nappendonly no\n`);
        brokerClient = new Redis({ host: redisHost, port: nextRedis, password: secret, lazyConnect: true, retryStrategy: () => null });
        brokerClient.on('error', () => {});
        await waitFor(() => brokerClient.connect().then(() => true, () => false), 'restored Redis', 15000, 250);
        const raw = await brokerClient.hget(prefix + ':workflow-execution:execution-' + execution, 'data');
        assert.ok(raw && hash(JSON.stringify(JSON.parse(raw))) === originalJob);
        assert.ok(await brokerClient.zscore(prefix + ':workflow-execution:completed', 'execution-' + execution));
        const recoveredSettings = { ...settings(restoredUrl, [nextApi, nextWorker, nextScheduler, nextRedis]),
          ...parseEnv(await readFile(environment, 'utf8')), API_SIGNUP_ENABLED: 'false' };
        recovered = services(recoveredSettings);
        for (const role of ['api', 'worker', 'dispatcher', 'dlq', 'scheduler']) {
          recovered.start(path.join(pkg, 'scripts/service.js'), {}, [], [role]);
        }
        await waitFor(() => request(nextApi, '/ready').then(r => r.ok, () => false), 'fresh package readiness', 30000, 500);
        const next = new OrqestraClient({ origin: host(nextApi), token });
        assert.equal((await next.triggerWorkflow(id, options)).execution_id, execution);
        assert.ok((await next.getExecution(execution)).steps.every(step => step.status === 'success'));
        assert.deepEqual(await proof(restored), original);
        process.env.DATABASE_URL = restoredUrl;
        process.env.CREDENTIAL_ENCRYPTION_KEY = recoveredSettings.CREDENTIAL_ENCRYPTION_KEY;
        const { resolveBearer } = require('../src/modules/auth/workflowCredentials');
        try {
          assert.ok(await resolveBearer(user.id, { id: metadata.id, version: metadata.version }, metadata.origin) === bearer);
        } finally { await require('../src/config/db').end(); }
        console.log('ORQESTRA_HOST_LOSS ' + JSON.stringify({ recoveryMs: Math.round(performance.now() - recoveryStart),
          archive: 'checksum verified', postgres: 'all fixture fingerprints matched', redis: 'retained completed job matched',
          vault: 'restored', scope: 'frozen synthetic recovery point with ready dependency binaries' }));
      } finally {
        try { await Promise.all([production.close(), recovered?.close()]); } finally {
          await sourceBroker.close();
          if (brokerClient?.status === 'ready') await brokerClient.shutdown('NOSAVE').catch(() => {});
          brokerClient?.disconnect();
          if (broker && broker.exitCode === null) await waitFor(() => broker.exitCode !== null, 'restored Redis shutdown', 5000);
        }
      }
    })));
