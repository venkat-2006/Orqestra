const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { test } = require('node:test');
const Redis = require('ioredis');
const { Queue, Worker } = require('bullmq');
const jwt = require('jsonwebtoken');
const { withDatabase } = require('./environment');
const { runMigrations } = require('../src/config/migrations');
const { allocatePorts, proxyFor, services, waitFor } = require('./process-fixtures');

test('operator monitoring and bounded reconciliation preserve execution evidence', { timeout: 65000 }, () =>
  withDatabase('monitor', async (pool, url) => {
    await runMigrations(pool, { apply: true });
    await pool.query(`INSERT INTO users (id,email,password_hash) VALUES (1,'operator-fixture@example.test','');
      INSERT INTO workflows (id,user_id,name,trigger_type,config) VALUES (1,1,'fixture','manual','{"steps":[]}');
      INSERT INTO executions (id,workflow_id,user_id,status,execution_version,queue_job_id,attempts_started) VALUES
        (1,1,1,'running',1,'execution-1',2),(2,1,1,'running',1,'execution-2',2),
        (3,1,1,'queued',NULL,NULL,NULL),(4,1,1,'success',1,'execution-4',1);
      INSERT INTO execution_steps (execution_id,step_id,step_type,status,checkpoint_key,action_started_at,output)
        VALUES (2,'private-step','http','running','fixture',NOW(),'{"private":"hidden-output"}');
      INSERT INTO execution_outbox (execution_id,kind) VALUES (1,'execution.enqueue'),(2,'execution.enqueue');`);
    const port = (await allocatePorts(1))[0];
    const redisPort = Number(process.env.ORQESTRA_TEST_REDIS_PORT);
    assert.ok(redisPort > 1024 && ![6379, 6380].includes(redisPort));
    const redisProxy = await proxyFor(redisPort);
    const databaseUrl = new URL(url);
    const pgProxy = await proxyFor(Number(databaseUrl.port));
    databaseUrl.port = String(pgProxy.port);
    const prefix = 'monitor-' + process.env.ORQESTRA_TEST_ID;
    const operator = randomBytes(32).toString('hex');
    const options = { host: '127.0.0.1', port: redisPort, password: process.env.ORQESTRA_TEST_REDIS_PASSWORD };
    const redis = new Redis({ ...options, commandTimeout: 3000 });
    redis.on('error', () => {});
    const queue = new Queue('workflow-execution', { connection: options, prefix });
    const burner = new Worker('workflow-execution', async () => { throw new Error('infrastructure_retry_exhausted'); },
      { connection: options, prefix });
    const group = services({ ...process.env, DATABASE_URL: databaseUrl.href, PORT: String(port),
      OPS_TOKEN: operator, OPS_RECOVERY_ENABLED: 'true', API_RATE_IP_MAX: '1',
      REDIS_HOST: '127.0.0.1', REDIS_PORT: String(redisProxy.port), REDIS_PREFIX: prefix, REDIS_PASSWORD: options.password });
    const request = (route, credential, method = 'GET') => fetch('http://127.0.0.1:' + port + route, {
      headers: credential ? { authorization: 'Bearer ' + credential } : {}, method, signal: AbortSignal.timeout(7000)
    });
    const status = async route => (await request(route, operator)).json();
    const restartProof = type => redis.keys(`orqestra:ops:v1:${prefix}:heartbeat:${type}:*`);
    const ready = () => waitFor(async () => {
      try { return (await request('/ready')).status === 200; } catch { return false; }
    }, 'monitoring API ready', 15000, 1250);
    try {
      for (const id of [1, 2]) await queue.add('execute-workflow', { executionId: id, workflowId: 1, userId: 1 }, { jobId: 'execution-' + id });
      await waitFor(async () => await queue.getFailedCount() === 2, 'retained failures');
      await burner.close();
      const api = group.start('server.js');
      await ready();
      assert.equal((await request('/live')).status, 200);
      assert.equal((await request('/ops/status')).status, 401);
      assert.equal((await request('/ops/status', jwt.sign({ id: 1 }, process.env.JWT_SECRET))).status, 401);
      assert.equal((await request('/not-a-route')).status, 404);
      assert.equal((await request('/not-a-route')).status, 429);
      await redis.set(`orqestra:ops:v1:${prefix}:heartbeat:worker:fixture`,
        JSON.stringify({ role: 'worker', at: Date.now() - 25000, state: 'ready' }), 'PX', 120000);
      const observed = await status('/ops/status');
      assert.equal(observed.queues['workflow-execution'].failed, 2);
      assert.equal(observed.postgres.executions.unmanaged_unresolved, 1);
      assert.equal(observed.postgres.outbox.pending, 2);
      assert.equal(observed.heartbeats.services.worker.state, 'stale');
      assert.equal(observed.heartbeats.services.api.ready, 1);
      const metrics = await request('/ops/metrics', operator);
      assert.match(await metrics.text(), /orqestra_http_rate_limit_rejections_total 1/);
      assert.match(metrics.headers.get('content-type'), /^text\/plain/);
      assert.equal((await request('/ops/executions/3', operator)).status, 404);
      assert.equal((await request('/ops/executions/3/reconcile', operator, 'POST')).status, 404);
      const listed = await status('/ops/executions?after=1');
      assert.deepEqual(listed.executions.map(row => row.id), [2]);
      const external = await status('/ops/executions/2');
      assert.ok(external.requires_operator_review);
      assert.doesNotMatch(JSON.stringify(external), /hidden-output|private-step|claim_token/);
      assert.equal((await (await request('/ops/executions/2/reconcile', operator, 'POST')).json()).result, 'review_required');

      const attempts = await Promise.all([1, 2].map(() => request('/ops/executions/1/reconcile', operator, 'POST').then(r => r.json())));
      assert.deepEqual(attempts.map(x => x.result).sort(), ['reconciled', 'unchanged']);
      const result = await status('/ops/executions/1');
      assert.equal(result.failure.category, 'infrastructure');
      assert.equal(result.queue.workflow.state, 'failed');
      assert.equal((await pool.query("SELECT count(*)::int AS n FROM execution_outbox WHERE kind='dlq.publish'")).rows[0].n, 1);
      assert.equal(await queue.getFailedCount(), 2);

      redisProxy.offline();
      assert.equal((await request('/live')).status, 200);
      await waitFor(async () => (await request('/ready')).status === 503, 'Redis outage degrades readiness', 15000, 1250);
      await waitFor(async () => (await status('/ops/status')).queues === null, 'Redis outage leaves protected diagnostics available');
      assert.ok((await status('/ops/status')).postgres);
      redisProxy.online();
      await ready();
      pgProxy.offline();
      await waitFor(async () => (await request('/ready')).status === 503, 'PostgreSQL outage degrades readiness', 15000, 1250);
      pgProxy.online();
      await ready();
      const [first] = await restartProof('api');
      assert.ok(first);
      await group.stop(api);
      assert.equal(await redis.exists(first), 0);
      group.start('server.js', { OPS_RECOVERY_ENABLED: 'false' });
      await ready();
      await waitFor(async () => (await restartProof('api')).length === 1, 'restarted API publishes one heartbeat');
      assert.notEqual((await restartProof('api'))[0], first);
      assert.equal((await request('/ops/executions/2/reconcile', operator, 'POST')).status, 404);
    } finally {
      try { await group.close(); } finally {
        await Promise.all([burner.close(), queue.close(), redisProxy.close(), pgProxy.close()]);
        redis.disconnect();
      }
    }
  }));
