const assert = require('node:assert/strict');
const { test } = require('node:test');
const { Queue, QueueEvents, Worker } = require('bullmq');
const { testDatabase } = require('./environment');

test('BullMQ round trip uses only the disposable authenticated Redis instance', async () => {
  testDatabase();
  const port = Number(process.env.ORQESTRA_TEST_REDIS_PORT);
  const password = process.env.ORQESTRA_TEST_REDIS_PASSWORD;
  assert.ok(Number.isInteger(port) && port > 1024 && ![6379, 6380].includes(port));
  assert.match(password, /^[a-f0-9]{48}$/);

  const connection = { host: '127.0.0.1', port, password };
  const name = 'test-' + process.env.ORQESTRA_TEST_ID;
  const queue = new Queue(name, { connection });
  const events = new QueueEvents(name, { connection });
  const worker = new Worker(name, async job => ({ value: job.data.value + 1 }), { connection });
  for (const emitter of [queue, events, worker]) emitter.on('error', () => {});

  try {
    await Promise.all([events.waitUntilReady(), worker.waitUntilReady()]);
    const job = await queue.add('fixture', { value: 41 }, { jobId: 'fixture-1' });
    assert.deepEqual(await job.waitUntilFinished(events, 5000), { value: 42 });
    assert.equal(await job.getState(), 'completed');
  } finally {
    await worker.close();
    await Promise.all([events.close(), queue.close()]);
  }
});
