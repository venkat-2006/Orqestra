const assert = require('node:assert/strict');
const { resolve } = require('node:path');
const { test } = require('node:test');
const { setTimeout: delay } = require('node:timers/promises');
const Redis = require('ioredis');
const { runMigrations } = require('../src/config/migrations');
const { createDeadLetterPublisher, deadLetterQueueName } = require('../src/deadletter/deadLetterQueue');
const { withDatabase } = require('./environment');
const { services, proxyFor, waitFor } = require('./process-fixtures');

test('DLQ consumer drains notices, cancels a late stalled check, and handles repeated shutdown', { timeout: 45000 }, () =>
  withDatabase('shutdown', async (pool, url) => {
    await runMigrations(pool, { apply: true });
    const port = Number(process.env.ORQESTRA_TEST_REDIS_PORT);
    assert.ok(port > 1024 && ![6379, 6380].includes(port));
    const prefix = 'shutdown-' + process.env.ORQESTRA_TEST_ID;
    const options = { host: '127.0.0.1', port, password: process.env.ORQESTRA_TEST_REDIS_PASSWORD };
    const redis = new Redis({ ...options, maxRetriesPerRequest: 1, commandTimeout: 2000 });
    redis.on('error', () => {});
    const proxy = await proxyFor(port);
    const group = services({ ...process.env, DATABASE_URL: url, REDIS_HOST: options.host,
      REDIS_PORT: String(proxy.port), REDIS_PASSWORD: options.password, REDIS_PREFIX: prefix });
    const entry = 'deadletter/dlqWorker.js';
    const clientName = prefix + ':' + Buffer.from(deadLetterQueueName).toString('base64');
    const idle = async () => (await redis.client('LIST')).split('\n').some(line =>
      line.includes('name=' + clientName + ' ') && line.includes('cmd=bzpopmin '));
    const waitIdle = () => waitFor(idle, 'DLQ consumer blocks for new jobs', 6500);
    const publisher = createDeadLetterPublisher(options, prefix);

    try {
      const consumer = group.start(entry);
      await waitIdle();
      await group.stop(consumer);
      assert.equal(await idle(), false);

      const restarted = group.start(entry);
      await waitIdle();
      proxy.offline();
      await waitFor(async () => !await idle(), 'interrupted blocking connection disconnects');
      proxy.online();
      await waitIdle();

      const executionId = 1;
      await pool.query(`INSERT INTO execution_failures
        (execution_id, workflow_id, user_id, failure_code, summary, attempts_started)
        VALUES ($1, 1, 1, 'processor_exhausted', 'Disposable shutdown test', 1)`, [executionId]);
      const client = await pool.connect();
      let stopped;
      try {
        await client.query('BEGIN');
        await client.query('SELECT 1 FROM execution_failures WHERE execution_id = $1 FOR UPDATE', [executionId]);
        await publisher.publish({ execution_id: executionId });
        await waitFor(async () => (await pool.query(`SELECT EXISTS (
          SELECT FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'
          AND query LIKE '%UPDATE execution_failures SET received_at%') AS waiting`)).rows[0].waiting,
        'DLQ consumer is waiting for the receipt row');
        restarted.send('shutdown');
        stopped = group.stop(restarted).then(() => ({ ok: true }), error => ({ error }));
        const drained = await Promise.race([stopped, delay(200, { pending: true })]);
        assert.deepEqual(drained, { pending: true });
      } finally {
        try { await client.query('ROLLBACK'); } finally { client.release(); }
      }
      assert.deepEqual(await stopped, { ok: true });
      assert.ok((await pool.query('SELECT received_at FROM execution_failures WHERE execution_id = $1', [executionId])).rows[0].received_at);
      assert.ok(await redis.zscore(prefix + ':' + deadLetterQueueName + ':completed', 'dlq-' + executionId));

      const fixture = resolve(__dirname, 'fixtures/hold-stalled-check.js');
      const checking = group.start(entry, {}, ['--require', fixture]);
      let pending = false;
      checking.on('message', message => { if (message === 'stalled-check-pending') pending = true; });
      await waitFor(() => pending, 'stalled check overlaps the shutdown request');
      await group.stop(checking);
      assert.equal(await idle(), false);
    } finally {
      try { await group.close(); } finally {
        await publisher.close();
        redis.disconnect();
        await proxy.close();
      }
    }
  }));
