const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID, randomBytes } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { readFile, writeFile } = require('node:fs/promises');
const path = require('node:path');
const { withDatabase } = require('./environment');
const { allocatePorts, waitFor } = require('./process-fixtures');
const { runMigrations } = require('../src/config/migrations');
const { hashPassword } = require('../src/utils/hash');
const { OrqestraClient } = require('../sdk');

test('packaged Linux image runs all Compose roles with authenticated disposable dependencies', { timeout: 150000 },
  () => withDatabase('container', async (pool, url) => {
    assert.equal(process.platform, 'linux');
    assert.equal(process.env.ORQESTRA_CONTAINER_IMAGE, 'orqestra-runtime:ci');
    await runMigrations(pool, { apply: true });
    const runtime = new URL(url);
    runtime.username = 'orqestra_runtime';
    runtime.password = randomBytes(24).toString('hex');
    await pool.query("CREATE ROLE orqestra_runtime LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE PASSWORD '" + runtime.password + "'");
    await pool.query(await readFile(path.resolve(__dirname, '../../DEPLOYMENT.sql'), 'utf8'));
    const email = 'container-fixture@example.test';
    const password = randomUUID();
    await pool.query('INSERT INTO users (email,password_hash) VALUES ($1,$2)', [email, await hashPassword(password)]);
    const [port, worker, scheduler] = await allocatePorts(3);
    const config = path.resolve('compose-runtime.env');
    const operator = randomUUID().replaceAll('-', '') + randomUUID().replaceAll('-', '');
    const fields = { DATABASE_URL: runtime.href, PORT: port, WORKER_HEALTH_PORT: worker, SCHEDULER_HEALTH_PORT: scheduler,
      JWT_SECRET: process.env.JWT_SECRET, REDIS_HOST: '127.0.0.1', REDIS_PORT: process.env.ORQESTRA_TEST_REDIS_PORT,
      REDIS_PASSWORD: process.env.ORQESTRA_TEST_REDIS_PASSWORD, OPS_TOKEN: operator,
      REDIS_PREFIX: 'compose-' + process.env.ORQESTRA_TEST_ID, EXECUTION_DAILY_QUOTA: 5 };
    await writeFile(config, Object.entries(fields).map(([key, value]) => key + '=' + value).join('\n') + '\n', { mode: 0o600 });
    const args = ['compose', '-f', path.resolve(__dirname, '../../deploy/compose.yaml'),
      '--project-name', 'ci-' + process.env.ORQESTRA_TEST_ID];
    const compose = (...command) => execFileSync('docker', [...args, ...command], { timeout: 45000, encoding: 'utf8',
      env: { ...process.env, ORQESTRA_DEPLOY_ENV: config, ORQESTRA_IMAGE: process.env.ORQESTRA_CONTAINER_IMAGE },
      stdio: ['ignore', 'pipe', 'pipe'] });
    const origin = 'http://127.0.0.1:' + port;
    const request = (route, options) => fetch(origin + route, { ...options, signal: AbortSignal.timeout(3000) });
    const readiness = label => waitFor(() => request('/ready').then(response => response.ok, () => false),
      label, 30000, 1250);
    let lastHeartbeat;
    try {
      compose('up', '-d', '--no-build', '--pull', 'never');
      await readiness('Compose readiness');
      await waitFor(async () => {
        const reply = await request('/ops/status', { headers: { authorization: 'Bearer ' + operator } });
        const services = reply.ok ? (await reply.json()).heartbeats?.services : undefined;
        lastHeartbeat = { status: reply.status, states: Object.fromEntries(Object.entries(services ?? {})
          .map(([name, heartbeat]) => [name, heartbeat.state])) };
        return ['api', 'worker', 'dispatcher', 'dlq', 'reconciler'].every(role => services?.[role]?.state === 'ready') &&
          services?.scheduler?.state === 'paused';
      }, 'Compose role heartbeats', 30000, 1250);
      assert.equal((await request('/auth/signup', { method: 'POST' })).status, 404);
      const auth = await request('/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email, password }) });
      assert.equal(auth.status, 200);
      const client = new OrqestraClient({ origin, token: (await auth.json()).token });
      const document = JSON.stringify({ apiVersion: 'orqestra/v1', kind: 'Workflow', spec: {
        name: 'Container fixture', trigger_type: 'manual', config: { steps: [{ id: 'log', type: 'log', message: 'Synthetic fixture' }] }
      } });
      const workflow = await client.importWorkflow({ format: 'json', document });
      const options = { idempotencyKey: randomUUID() };
      const first = await client.triggerWorkflow(workflow.id, options);
      assert.equal((await client.waitForExecution(first.execution_id, { deadlineMs: 20000 })).execution.status, 'success');
      compose('restart', 'api', 'worker');
      await readiness('Compose recovery');
      assert.equal((await client.triggerWorkflow(workflow.id, options)).execution_id, first.execution_id);
      assert.equal((await client.getExecution(first.execution_id)).steps[0].status, 'success');
    } catch (error) {
      console.log(JSON.stringify({ heartbeat: lastHeartbeat, running: compose('ps', '--status', 'running', '--services').trim().split(/\s+/) }));
      throw error;
    } finally {
      compose('down', '--timeout', '20');
    }
  }));
