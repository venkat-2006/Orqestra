const assert = require('node:assert/strict');
const { randomBytes, randomUUID } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { readFileSync } = require('node:fs');
const { cpus, platform, totalmem } = require('node:os');
const { setTimeout: delay } = require('node:timers/promises');
const { Queue } = require('bullmq');
const { withDatabase } = require('./environment');
const { runMigrations } = require('../src/config/migrations');
const { services, allocatePorts, waitFor } = require('./process-fixtures');
const { signature } = require('../src/modules/workflow/webhookSignature');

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

function cpuSeconds(pid) {
  try {
    if (process.platform === 'win32') {
      const data = execFileSync('powershell.exe', ['-NoProfile', '-Command',
        "(Get-Process -Id " + pid + ").CPU.ToString([Globalization.CultureInfo]::InvariantCulture)"],
      { encoding: 'utf8', windowsHide: true });
      return round(Number(data.trim()));
    }
    const ticks = Number(execFileSync('getconf', ['CLK_TCK'], { encoding: 'utf8' }));
    const fields = readFileSync('/proc/' + pid + '/stat', 'utf8').trim().split(') ').at(-1).split(' ');
    return round((Number(fields[11]) + Number(fields[12])) / ticks);
  } catch { return null; }
}

withDatabase('benchmark', async (pool, databaseUrl) => {
  const soakMinutes = Number(process.env.ORQESTRA_TEST_SOAK_MINUTES ?? 0);
  assert.ok(soakMinutes === 0 || Number.isInteger(soakMinutes) && soakMinutes >= 30 && soakMinutes <= 60);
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
    DASHBOARD_ENABLED: 'false', API_RATE_IP_MAX: '5000', API_RATE_USER_MAX: '5000', WEBHOOKS_ENABLED: 'true',
    CREDENTIAL_ENCRYPTION_KEY: randomBytes(32).toString('hex'), EXECUTION_ACTIVE_OWNER_LIMIT: '100',
    EXECUTION_DAILY_QUOTA: soakMinutes ? '1500' : '160', WORKER_STEP_PARALLELISM: '4',
    API_RATE_EXECUTION_READ_MAX: '5000', API_RATE_TRIGGER_REQUEST_MAX: '5000', API_RATE_TRIGGER_ADMISSION_MAX: '5000'
  });
  const results = { platform: platform(), architecture: process.arch, node: process.version,
    cpu: cpus()[0]?.model, logicalCpus: cpus().length, hostRamMiB: round(totalmem() / 1048576) };
  async function request(route, {...options} = {}) {
    const before = performance.now();
    const response = await fetch('http://127.0.0.1:' + port + route, {
      method: options.method, signal: AbortSignal.timeout(5000),
      headers: { ...options.headers, ...(options.jwt ? { authorization: 'Bearer ' + options.jwt } : {}),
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
    if (soakMinutes) {
      const worker = group.start('workers/executionWorker.js', { WORKER_CONCURRENCY: '2' });
      const broker = await queue.client;
      const samples = [];
      const reads = [];
      const admissions = [];
      const ids = [];
      let peakObservedWaiting = 0;
      let peakObservedActive = 0;
      await waitFor(() => fetch('http://127.0.0.1:' + workerPort + '/worker-health').then(r => r.ok, () => false),
        'soak worker');
      async function observeQueue() {
        const counts = await queue.getJobCounts('waiting', 'active');
        peakObservedWaiting = Math.max(peakObservedWaiting, counts.waiting);
        peakObservedActive = Math.max(peakObservedActive, counts.active);
        return counts;
      }
      async function sample() {
        const { rows: [db] } = await pool.query(
          'SELECT numbackends, pg_database_size(current_database()) AS bytes FROM pg_stat_database WHERE datname=current_database()');
        const memory = (await broker.info('memory')).match(/^used_memory:(\d+)/m)?.[1];
        assert.ok(memory);
        const counts = await observeQueue();
        const row = { admitted: ids.length, ...counts, dbConnections: db.numbackends, dbBytes: Number(db.bytes),
          redisMiB: round(Number(memory) / 1048576),
          api: { rssMiB: rss(api.pid), cpuSeconds: cpuSeconds(api.pid) },
          worker: { rssMiB: rss(worker.pid), cpuSeconds: cpuSeconds(worker.pid) },
          dispatcher: { rssMiB: rss(dispatcher.pid), cpuSeconds: cpuSeconds(dispatcher.pid) } };
        samples.push(row);
        console.log('ORQESTRA_SOAK_SAMPLE ' + JSON.stringify(row));
      }
      await sample();
      const started = performance.now();
      const deadline = started + soakMinutes * 60_000;
      let nextSample = started + 60_000;
      while (performance.now() < deadline) {
        assert.ok([api, dispatcher, worker].every(process => process.exitCode === null && process.signalCode === null));
        const batchStarted = performance.now();
        const batch = await concurrent(2, 2, () => request('/executions/' + workflow.id + '/trigger',
          { method: 'POST', expected: 202, jwt, key: randomUUID() }));
        ids.push(...batch.map(item => item.value.execution_id));
        admissions.push(...batch.map(item => item.ms));
        reads.push((await request('/executions/overview', { jwt })).ms);
        await observeQueue();
        if (performance.now() >= nextSample) {
          await sample();
          nextSample += 60_000;
        }
        await delay(Math.max(0, Math.min(deadline, batchStarted + 5000) - performance.now()));
      }
      const { rows: [evidence] } = await waitFor(async () => {
        const outcome = await pool.query(
          `SELECT count(*) FILTER (WHERE status='success')::int AS success,
            count(*) FILTER (WHERE status='failed')::int AS failed,
            (SELECT count(*)::int FROM execution_steps WHERE execution_id=ANY($1::int[]) AND status='success') AS checkpoints,
            (SELECT count(*)::int FROM api_idempotency WHERE execution_id=ANY($1::int[])) AS receipts
            FROM executions WHERE id=ANY($1::int[])`, [ids]);
        return outcome.rows[0].success + outcome.rows[0].failed === ids.length && outcome;
      }, 'soak completion', 60_000);
      await sample();
      const finalCounts = await queue.getJobCounts('waiting', 'active', 'failed', 'completed');
      const elapsedSeconds = round((performance.now() - started) / 1000);
      console.log('ORQESTRA_SOAK ' + JSON.stringify({ ...results, elapsedSeconds, count: ids.length,
        throughput: round(ids.length / elapsedSeconds), admission: timings(admissions), overview: timings(reads),
        evidence, finalCounts, peakObservedWaiting, peakObservedActive, samples }));
      assert.deepEqual(evidence, { success: ids.length, failed: 0, checkpoints: ids.length, receipts: ids.length });
      assert.equal(finalCounts.waiting + finalCounts.active + finalCounts.failed, 0);
      assert.equal(finalCounts.completed, ids.length);
      return;
    }
    await pool.query("INSERT INTO executions(workflow_id,user_id,status) SELECT $1,$2,'success' FROM generate_series(1,5000)",
      [workflow.id, user.id]);
    await pool.query('ANALYZE executions');
    await concurrent(16, 8, () => request('/executions/overview', { jwt }));
    const startReads = performance.now();
    const reads = await concurrent(240, 8, () => request('/executions/overview', { jwt }));
    results.overview = { ...timings(reads.map(row => row.ms)), requestsPerSecond: round(240000 / (performance.now() - startReads)) };
    const history = await concurrent(120, 12, () => request('/executions?limit=50', { jwt }));
    results.history = timings(history.map(row => row.ms));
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
    const sharedKey = randomUUID();
    const duplicates = await concurrent(20, 12, () => request('/executions/' + workflow.id + '/trigger',
      { method: 'POST', expected: 202, jwt, key: sharedKey }));
    assert.equal(new Set(duplicates.map(row => row.value.execution_id)).size, 1);
    results.duplicateAdmission = timings(duplicates.map(row => row.ms));
    const { value: hook } = await request('/workflows/' + workflow.id + '/webhook', { method: 'PUT', jwt });
    const timestamp = String(Math.floor(Date.now() / 1000));
    const delivery = 'benchmark-event';
    const payload = {};
    const signed = 'v1=' + signature(hook.secret, timestamp, delivery, Buffer.from(JSON.stringify(payload))).toString('hex');
    const hooks = await concurrent(20, 12, () => request('/hooks/' + hook.id, {
      method: 'POST', expected: 202, data: payload,
      headers: { 'x-orqestra-timestamp': timestamp, 'x-orqestra-delivery': delivery, 'x-orqestra-signature': signed }
    }));
    assert.equal(new Set(hooks.map(row => row.value.execution_id)).size, 1);
    results.webhookReplay = timings(hooks.map(row => row.ms));
    for (const [capacity, size, count] of [[2, 5, 24], [5, 25, 60], [5, 100, 12]]) {
      console.log('ORQESTRA_BENCHMARK_PHASE ' + JSON.stringify({ capacity, steps: size, count }));
      const steps = Array.from({ length: size }, (_, i) => ({ id: 'step-' + i, type: 'log',
        depends_on: i < 8 ? [] : ['step-' + (i - 8)], message: 'Synthetic load' }));
      const { value: target } = await request('/workflows', { method: 'POST', jwt,
        data: { name: 'Load ' + size, trigger_type: 'manual', config: { steps } } });
      const batch = await concurrent(count, 12, () => request('/executions/' + target.id + '/trigger',
        { method: 'POST', expected: 202, jwt, key: randomUUID() }));
      const ids = batch.map(row => row.value.execution_id);
      const initial = await waitFor(async () => {
        const waiting = await queue.getWaitingCount();
        return waiting >= count && waiting;
      }, 'synthetic backlog');
      const launch = () => group.start('workers/executionWorker.js', { WORKER_CONCURRENCY: String(capacity) });
      const started = performance.now();
      let worker = launch();
      let crash;
      if (size === 100) {
        await waitFor(async () => (await queue.getActiveCount()) > 0, 'active fixture run', 10000, 20);
        await group.stop(worker, true);
        crash = performance.now();
        worker = launch();
      }
      let peakWaiting = initial;
      let peakActive = 0;
      let done = 0;
      while (performance.now() - started < 180000) {
        const counts = await queue.getJobCounts('waiting', 'active');
        peakWaiting = Math.max(peakWaiting, counts.waiting);
        peakActive = Math.max(peakActive, counts.active);
        const { rows: [outcome] } = await pool.query(
          "SELECT count(*) FILTER (WHERE status='success')::int AS done, count(*) FILTER (WHERE status='failed')::int AS failed " +
          'FROM executions WHERE id=ANY($1::int[])', [ids]);
        assert.equal(outcome.failed, 0);
        done = outcome.done;
        if (outcome.done === ids.length) break;
        await delay(200);
      }
      assert.equal(done, count, 'All synthetic jobs must finish inside the 180-second budget');
      const seconds = (performance.now() - started) / 1000;
      const { rows } = await pool.query(`SELECT duration_ms FROM executions WHERE id=ANY($1::int[])`, [ids]);
      results.worker.push({ capacity, steps: size, completed: count, errorRate: 0, seconds: round(seconds),
        jobsPerSecond: round(count / seconds), peakWaiting, peakActive, admission: timings(batch.map(row => row.ms)),
        execution: timings(rows.map(row => Number(row.duration_ms))), workerRssMiB: rss(worker.pid),
        workerCpuSeconds: cpuSeconds(worker.pid), crashToFullDrainMs: crash ? round(performance.now() - crash) : null });
      console.log('ORQESTRA_BENCHMARK_BATCH ' + JSON.stringify(results.worker.at(-1)));
      await group.stop(worker);
    }
    const redisClient = await queue.client;
    const memory = (await redisClient.info('memory')).match(/^used_memory:(\d+)/m)?.[1];
    const { rows: [stats] } = await pool.query(
      'SELECT numbackends, blks_read, blks_hit, pg_database_size(current_database()) AS bytes FROM pg_stat_database WHERE datname=current_database()');
    results.resources = { apiRssMiB: rss(api.pid), dispatcherRssMiB: rss(dispatcher.pid),
      apiCpuSeconds: cpuSeconds(api.pid), dispatcherCpuSeconds: cpuSeconds(dispatcher.pid),
      redisUsedMiB: round(Number(memory) / 1048576), postgres: stats };
    console.log('ORQESTRA_BENCHMARK ' + JSON.stringify(results));
  } finally {
    try { await group.close(); } finally { await queue.close(); }
  }
}).catch(error => {
  const frame = String(error.stack).split('\n').find(line => line.includes('benchmark.js:'));
  console.error('Disposable benchmark failed:', error.name, error.code ?? '', frame?.trim() ?? '');
  if (error.code === 'ERR_ASSERTION' && typeof error.actual === 'number' && typeof error.expected === 'number') {
    console.error('Synthetic numeric diagnostic:', error.actual, 'expected', error.expected);
  }
  process.exitCode = 1;
});
