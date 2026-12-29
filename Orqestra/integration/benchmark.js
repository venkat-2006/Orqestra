const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { readFileSync } = require('node:fs');
const { cpus, platform, totalmem } = require('node:os');
const { setTimeout: delay } = require('node:timers/promises');
const { Queue } = require('bullmq');
const { withDatabase } = require('./environment');
const { runMigrations } = require('../src/config/migrations');
const { services, allocatePorts, waitFor } = require('./process-fixtures');

const round = n => Math.round(n * 100) / 100;
function timings(values) {
  values.sort((a, b) => a - b);
  const percentile = p => round(values[Math.ceil(values.length * p) - 1]);
  return { n: values.length, p50Ms: percentile(.5), p95Ms: percentile(.95), p99Ms: percentile(.99) };
}

async function concurrent(count, limit, task) {
  let cursor = 0;
  const results = [];
  await Promise.all(Array.from({ length: limit }, async () => {
    while (cursor < count) {
      const index = cursor++;
      results[index] = await task(index);
    }
  }));
  return results;
}

function rss(pid) {
  try {
    if (process.platform === 'win32') {
      const snapshot = execFileSync('tasklist.exe', ['/FI', 'PID eq ' + pid, '/FO', 'CSV', '/NH'], { encoding: 'utf8', windowsHide: true });
      const kib = snapshot.match(/"([\d,.\s]+)\s*K"\s*$/i)?.[1];
      return kib ? round(Number(kib.replace(/\D/g, '')) / 1024) : null;
    }
    const kib = readFileSync('/proc/' + pid + '/status', 'utf8').match(/^VmRSS:\s+(\d+)\s+kB/m)?.[1];
    return kib ? round(Number(kib) / 1024) : null;
  } catch {
    return null;
  }
}

withDatabase('benchmark', async (pool, databaseUrl) => {
  await runMigrations(pool, { apply: true });
  const [port, workerPort] = await allocatePorts(2);
  const redisPort = Number(process.env.ORQESTRA_TEST_REDIS_PORT);
  assert.ok(redisPort > 1024 && ![6379, 6380].includes(redisPort));
  const prefix = 'benchmark-' + process.env.ORQESTRA_TEST_ID;
  const redis = { host: '127.0.0.1', port: redisPort, password: process.env.ORQESTRA_TEST_REDIS_PASSWORD };
  const queue = new Queue('workflow-execution', { connection: redis, prefix });
  const group = services({
    ...process.env, DATABASE_URL: databaseUrl, PORT: String(port), WORKER_HEALTH_PORT: String(workerPort),
    REDIS_HOST: redis.host, REDIS_PORT: String(redis.port), REDIS_PASSWORD: redis.password, REDIS_PREFIX: prefix,
    DASHBOARD_ENABLED: 'false', API_RATE_IP_MAX: '5000', API_RATE_USER_MAX: '5000',
    API_RATE_EXECUTION_READ_MAX: '5000', API_RATE_TRIGGER_REQUEST_MAX: '5000', API_RATE_TRIGGER_ADMISSION_MAX: '5000'
  });
  const results = { platform: platform(), architecture: process.arch, node: process.version,
    logicalCpus: cpus().length, hostRamMiB: round(totalmem() / 1048576) };
  async function request(route, {...options} = {}) {
    const before = performance.now();
    const response = await fetch('http://127.0.0.1:' + port + route, {
      method: options.method, signal: AbortSignal.timeout(5000),
      headers: { ...(options.jwt ? { authorization: 'Bearer ' + options.jwt } : {}),
        ...(options.data ? { 'Content-Type': 'application/json' } : {}),
        ...(options.key ? { 'Idempotency-Key': options.key } : {}) },
      body: options.data ? JSON.stringify(options.data) : undefined
    });
    assert.equal(response.status, options.expected ?? 200);
    return { value: await response.json(), ms: performance.now() - before };
  }

  try {
    const api = group.start('server.js');
    const dispatcher = group.start('queue/outboxDispatcher.js');
    await waitFor(() => request('/ready').then(() => true, () => false), 'benchmark API');
    const { value: { token: jwt, user } } = await request('/auth/signup', { method: 'POST',
      data: { email: 'benchmark@example.test', password: randomUUID() } });
    const { value: workflow } = await request('/workflows', { method: 'POST', jwt,
      data: { name: 'Benchmark', trigger_type: 'manual', config: { steps: [{ id: 'log', type: 'log', message: 'benchmark' }] } } });
    await pool.query("INSERT INTO executions(workflow_id,user_id,status) SELECT $1,$2,'success' FROM generate_series(1,5000)",
      [workflow.id, user.id]);
    await pool.query('ANALYZE executions');
    await concurrent(16, 8, () => request('/executions/overview', { jwt }));
    const startReads = performance.now();
    const reads = await concurrent(240, 8, () => request('/executions/overview', { jwt }));
    results.overview = { ...timings(reads.map(row => row.ms)), requestsPerSecond: round(240000 / (performance.now() - startReads)) };
    const sql = await concurrent(30, 1, async () => {
      const start = performance.now();
      await pool.query('SELECT count(*) FROM executions WHERE user_id=$1', [user.id]);
      return performance.now() - start;
    });
    const { rows: [plan] } = await pool.query(
      'EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) SELECT count(*) FROM executions WHERE user_id=$1', [user.id]);
    results.postgres = { ...timings(sql), rows: 5000, executionMs: plan['QUERY PLAN'][0]['Execution Time'],
      sharedHitBlocks: plan['QUERY PLAN'][0].Plan['Shared Hit Blocks'] };
    results.worker = [];
    for (const capacity of [2, 5]) {
      const worker = group.start('workers/executionWorker.js', { WORKER_CONCURRENCY: String(capacity) });
      await waitFor(() => fetch('http://127.0.0.1:' + workerPort + '/worker-health').then(res => res.ok, () => false), 'benchmark worker');
      const started = performance.now();
      const batch = await concurrent(20, 5, () => request('/executions/' + workflow.id + '/trigger',
        { method: 'POST', expected: 202, jwt, key: randomUUID() }));
      const ids = batch.map(row => row.value.execution_id);
      let peakWaiting = 0;
      let peakActive = 0;
      while (performance.now() - started < 80000) {
        const counts = await queue.getJobCounts('waiting', 'active');
        peakWaiting = Math.max(peakWaiting, counts.waiting);
        peakActive = Math.max(peakActive, counts.active);
        const { rows: [outcome] } = await pool.query(
          "SELECT count(*) FILTER (WHERE status='success')::int AS done, count(*) FILTER (WHERE status='failed')::int AS failed " +
          'FROM executions WHERE id=ANY($1::int[])', [ids]);
        assert.equal(outcome.failed, 0);
        if (outcome.done === ids.length) break;
        await delay(200);
      }
      assert.ok(performance.now() - started < 80000, 'all benchmark jobs must finish');
      const seconds = (performance.now() - started) / 1000;
      results.worker.push({ capacity, completed: 20, seconds: round(seconds), jobsPerSecond: round(20 / seconds),
        peakWaiting, peakActive, admission: timings(batch.map(row => row.ms)), workerRssMiB: rss(worker.pid) });
      await group.stop(worker);
    }
    const redisClient = await queue.client;
    const memory = (await redisClient.info('memory')).match(/^used_memory:(\d+)/m)?.[1];
    const { rows: [stats] } = await pool.query(
      'SELECT numbackends, blks_read, blks_hit, pg_database_size(current_database()) AS bytes FROM pg_stat_database WHERE datname=current_database()');
    results.resources = { apiRssMiB: rss(api.pid), dispatcherRssMiB: rss(dispatcher.pid),
      redisUsedMiB: round(Number(memory) / 1048576), postgres: stats };
    console.log('ORQESTRA_BENCHMARK ' + JSON.stringify(results));
  } finally {
    try { await group.close(); } finally { await queue.close(); }
  }
}).catch(error => {
  console.error('Disposable benchmark failed: ' + error.name);
  process.exitCode = 1;
});
