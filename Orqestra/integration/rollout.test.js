const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { test } = require('node:test');
const { mkdtemp, writeFile } = require('node:fs/promises');
const { resolve, join } = require('node:path');
const Redis = require('ioredis');
const { setTimeout: delay } = require('node:timers/promises');
const { withDatabase } = require('./environment');
const { prepareRehearsal } = require('./rehearsal');
const { waitFor, proxyFor, allocatePorts, services } = require('./process-fixtures');

test('actual API, worker, scheduler, dispatcher and DLQ processes rehearse rollout', { timeout: 100000 }, t =>
  withDatabase('rollout', async (pool, url) => {
    await prepareRehearsal(pool, url, message => t.diagnostic(message));
    const historical = (await pool.query('SELECT count(*) FROM executions WHERE execution_version IS NULL')).rows[0].count;
    const managedBefore = (await pool.query('SELECT count(*)::int AS count FROM executions WHERE execution_version=1')).rows[0].count;
    const redisPort = Number(process.env.ORQESTRA_TEST_REDIS_PORT);
    assert.ok(redisPort > 1024 && ![6379, 6380].includes(redisPort));
    const originalTestUrl = new URL(url);
    const pgProxy = await proxyFor(Number(originalTestUrl.port));
    const redisProxy = await proxyFor(redisPort);
    const [apiPort, workerPort, schedulerPort, secondSchedulerPort, secondWorkerPort] = await allocatePorts(5);
    const gateDirectory = await mkdtemp(resolve('rollout-gates-'));
    const parallelGate = join(gateDirectory, 'parallel');
    const crashGate = join(gateDirectory, 'crash');
    const workerFixture = ['--require', resolve(__dirname, 'rollout-worker-fixture.js')];
    const childUrl = new URL(originalTestUrl);
    childUrl.port = String(pgProxy.port);
    const prefix = 'rollout-' + process.env.ORQESTRA_TEST_ID;
    const redis = new Redis({ host: '127.0.0.1', port: redisPort,
      password: process.env.ORQESTRA_TEST_REDIS_PASSWORD, maxRetriesPerRequest: 1, commandTimeout: 3000 });
    redis.on('error', () => {});
    const group = services({
      ...process.env, DATABASE_URL: childUrl.href, MIGRATION_DATABASE_URL: '',
      REDIS_HOST: '127.0.0.1', REDIS_PORT: String(redisProxy.port), REDIS_PREFIX: prefix,
      REDIS_PASSWORD: process.env.ORQESTRA_TEST_REDIS_PASSWORD,
      HTTP_ALLOWED_ORIGINS: '', HTTP_IDEMPOTENT_ENDPOINTS: '', LOG_LEVEL: 'silent',
      PORT: String(apiPort), WORKER_HEALTH_PORT: String(workerPort), SCHEDULER_HEALTH_PORT: String(schedulerPort),
      SCHEDULER_ENABLED: 'false', WORKER_STALLED_INTERVAL_MS: '1500',
      ROLL_OUT_PARALLEL_GATE: parallelGate, ROLL_OUT_CRASH_GATE: crashGate
    });
    const request = async (pathname, { token, method = 'GET', body } = {}) => {
      const headers = token ? { authorization: 'Bearer ' + token } : {};
      if (body) headers['content-type'] = 'application/json';
      const response = await fetch('http://127.0.0.1:' + apiPort + pathname, {
        method, headers, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(7000)
      });
      return { status: response.status, body: await response.json() };
    };
    const healthy = async (port, route) => {
      let lastStatus;
      let rateLimitRedis;
      try {
        return await waitFor(async () => {
          try {
            const response = await fetch('http://127.0.0.1:' + port + route, { signal: AbortSignal.timeout(1000) });
            lastStatus = response.status;
            if (response.ok && route === '/health') rateLimitRedis = (await response.json()).rate_limit_redis;
            return response.ok && (route !== '/health' || rateLimitRedis === 'available');
          } catch {
            return false;
          }
        }, route, 15000, 1250);
      } catch (error) {
        t.diagnostic(`Last ${route} response: ${lastStatus ?? 'unreachable'}; rate-limit Redis: ${rateLimitRedis ?? 'unknown'}`);
        throw error;
      }
    };
    const state = async id => (await pool.query(
      'SELECT status, attempts_started, workflow_snapshot, failure_code FROM executions WHERE id=$1', [id]
    )).rows[0];
    const steps = async id => (await pool.query(
      'SELECT step_id,status,output,retry_count,started_at FROM execution_steps WHERE execution_id=$1 ORDER BY step_id',[id]
    )).rows;
    try {
      const operator = randomBytes(32).toString('hex');
      const api = group.start('server.js', { REDIS_PORT: String(redisPort), OPS_TOKEN: operator });
      let worker = group.start('workers/executionWorker.js', {}, workerFixture);
      const secondWorker = group.start('workers/executionWorker.js', { WORKER_HEALTH_PORT: String(secondWorkerPort) }, workerFixture);
      let scheduler = group.start('scheduler/schedulerService.js');
      let dispatcher = group.start('queue/outboxDispatcher.js');
      let consumer = group.start('deadletter/dlqWorker.js');
      try {
        await Promise.all([healthy(apiPort, '/health'), healthy(workerPort, '/worker-health'),
          healthy(secondWorkerPort, '/worker-health'), healthy(schedulerPort, '/scheduler-health')]);
      } catch (error) {
        group.assertRunning(api, worker, secondWorker, scheduler, dispatcher, consumer);
        throw error;
      }
      group.assertRunning(api, worker, secondWorker, scheduler, dispatcher, consumer);
      let lastHeartbeat;
      try {
        // Heartbeats update every five seconds and status is cached for three.
        // Keep this poll well within the shared 60-request health budget.
        await waitFor(async () => {
          const response = await request('/ops/status', { token: operator });
          assert.equal(response.status, 200, 'Heartbeat polling must stay within the real API rate limit');
          lastHeartbeat = response.body.heartbeats?.services;
          return lastHeartbeat?.scheduler.state === 'paused' && lastHeartbeat.worker.ready === 2 &&
            ['api', 'dispatcher', 'reconciler', 'dlq'].every(role => lastHeartbeat[role].ready === 1);
        }, 'all runtime roles publish fresh heartbeats with scheduling paused', 15000, 1000);
      } catch (error) {
        t.diagnostic('Last heartbeat counts: ' + JSON.stringify(Object.fromEntries(
          Object.entries(lastHeartbeat ?? {}).map(([role, state]) => [role, { ready: state.ready, state: state.state }])
        )));
        throw error;
      }

      async function account() {
        const credentials = { email: randomBytes(8).toString('hex') + '@example.test',
          password: randomBytes(16).toString('hex') };
        assert.equal((await request('/auth/signup', { method: 'POST', body: credentials })).status, 200);
        const login = await request('/auth/login', { method: 'POST', body: credentials });
        assert.equal(login.status, 200);
        assert.equal(Object.hasOwn(login.body.user, 'password_hash'), false);
        return login.body.token;
      }
      const owner = await account();
      const stranger = await account();
      const log = (id, depends_on = []) => ({ id, type: 'log', message: id, depends_on });
      async function create(steps, trigger_type = 'manual') {
        const result = await request('/workflows', { token: owner, method: 'POST',
          body: { name: 'rollout fixture', trigger_type, config: { steps },
            ...(trigger_type === 'cron' && { cron_expression: '0 0 * * *' }) } });
        assert.equal(result.status, 200);
        return result.body.id;
      }
      async function trigger(workflow) {
        const result = await request('/executions/' + workflow + '/trigger', { token: owner, method: 'POST' });
        assert.equal(result.status, 202);
        return result.body.execution_id;
      }

      const workflow = await create([log('join', ['left','right']), log('left'), log('right')]);
      redisProxy.offline();
      const manual = await trigger(workflow);
      const accepted = await state(manual);
      assert.equal(accepted.status, 'pending');
      assert.equal(accepted.workflow_snapshot.steps.length, 3);
      assert.equal((await pool.query(
        "SELECT count(*) FROM execution_outbox WHERE kind='execution.enqueue' AND execution_id=$1", [manual]
      )).rows[0].count, '1');
      assert.equal((await request('/executions/' + manual, { token: stranger })).status, 404);
      redisProxy.online();
      await waitFor(async () => {
        const rows = await steps(manual);
        return rows.filter(row => row.status === 'running').length === 2 &&
          rows.find(row => row.step_id === 'join').status === 'pending';
      }, 'parallel branches before dependent join', 25000);
      await writeFile(parallelGate, '');
      await waitFor(async () => (await state(manual)).status === 'success', 'completed manual workflow');
      const output = await request('/executions/' + manual, { token: owner });
      assert.equal(output.status, 200);
      assert.deepEqual(output.body.steps.map(step => step.output.message).sort(), ['join', 'left', 'right']);

      pgProxy.offline();
      assert.equal((await request('/executions/' + manual, { token: owner })).status, 500);
      pgProxy.online();
      await waitFor(async () => (await request('/executions/' + manual, { token: owner })).status === 200,
        'API recovers from PostgreSQL transport interruption');

      const cron = await create([log('cron')], 'cron');
      await pool.query("UPDATE workflows SET next_run_at=NOW()-INTERVAL '1 minute' WHERE id=$1", [cron]);
      await group.stop(scheduler);
      scheduler = group.start('scheduler/schedulerService.js', { SCHEDULER_ENABLED: 'true' });
      const secondScheduler = group.start('scheduler/schedulerService.js',
        { SCHEDULER_ENABLED: 'true', SCHEDULER_HEALTH_PORT: String(secondSchedulerPort) });
      await Promise.all([healthy(schedulerPort, '/scheduler-health'), healthy(secondSchedulerPort, '/scheduler-health')]);
      await waitFor(async () => (await pool.query(
        "SELECT 1 FROM executions WHERE workflow_id=$1 AND scheduled_for IS NOT NULL AND status='success'", [cron]
      )).rowCount, 'cron workflow completes with two schedulers', 25000);
      assert.equal((await pool.query('SELECT count(*) FROM executions WHERE workflow_id=$1', [cron])).rows[0].count, '1');

      await group.stop(secondWorker);
      const crashing = await trigger(await create([log('saved'), log('interrupted', ['saved'])]));
      await waitFor(async () => (await steps(crashing)).some(s => s.step_id === 'interrupted' && s.status === 'running'),
        'second action journaled before worker termination');
      const first = (await steps(crashing)).find(s => s.step_id === 'saved');
      assert.equal(first.status, 'success');
      await group.stop(worker, true);
      // Deterministically expire only the two leases attached to this disposable job.
      assert.equal(await redis.pexpire(prefix + ':workflow-execution:execution-' + crashing + ':lock', 1), 1);
      await pool.query("UPDATE executions SET claim_expires_at=NOW()-INTERVAL '1 second' WHERE id=$1", [crashing]);
      worker = group.start('workers/executionWorker.js');
      await healthy(workerPort, '/worker-health');
      await waitFor(async () => (await state(crashing)).status === 'success', 'real worker resumes expired job', 25000);
      const after = await steps(crashing);
      assert.deepEqual(after.find(s => s.step_id === 'saved'), first);
      assert.equal(after.find(s => s.step_id === 'interrupted').retry_count, 1);
      assert.equal((await state(crashing)).attempts_started, 2);

      const invalidWorkflow = await create([log('never-runs')]);
      await group.stop(dispatcher);
      const invalid = await trigger(invalidWorkflow);
      await pool.query("UPDATE executions SET workflow_snapshot='{}' WHERE id=$1", [invalid]);
      dispatcher = group.start('queue/outboxDispatcher.js');
      await waitFor(async () => (await pool.query(
        'SELECT 1 FROM execution_failures WHERE execution_id=$1 AND received_at IS NOT NULL', [invalid]
      )).rowCount, 'DLQ notice published and consumed after dispatcher restart', 18000);
      assert.equal((await state(invalid)).failure_code, 'invalid_workflow_snapshot');
      assert.deepEqual(await steps(invalid), []);
      assert.equal((await pool.query('SELECT count(*) FROM executions WHERE execution_version IS NULL')).rows[0].count, historical);
      assert.equal((await pool.query('SELECT count(*)::int AS count FROM executions WHERE execution_version=1')).rows[0].count, managedBefore + 4);

      await Promise.all([group.stop(scheduler), group.stop(secondScheduler)]);
      await group.stop(worker);
      await group.stop(dispatcher);
      await group.stop(consumer);
      await group.stop(api);
      dispatcher = group.start('queue/outboxDispatcher.js');
      consumer = group.start('deadletter/dlqWorker.js');
      await delay(1500);
      group.assertRunning(dispatcher, consumer);
      assert.equal((await pool.query("SELECT count(*) FROM execution_failures WHERE execution_id=$1 AND received_at IS NOT NULL",
        [invalid])).rows[0].count, '1');
      await Promise.all([group.stop(dispatcher), group.stop(consumer)]);
    } finally {
      try {
        await Promise.all([writeFile(parallelGate, ''), writeFile(crashGate, '')]);
        await group.close();
      } finally {
        redis.disconnect();
        await Promise.all([pgProxy.close(), redisProxy.close()]);
      }
    }
  })
);
