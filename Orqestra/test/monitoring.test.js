const assert = require('node:assert/strict');
const { test } = require('node:test');
const { summarizeHeartbeats } = require('../src/observability/heartbeat');
const { prometheus } = require('../src/observability/httpMetrics');

test('heartbeats distinguish missing, stale, paused and ready instances', () => {
  const now = 100000;
  const { api, worker, dlq, scheduler, dispatcher } = summarizeHeartbeats([
    { role: 'api', at: now - 100, state: 'ready' },
    { role: 'worker', at: now - 25000, state: 'ready', stalls: 5 },
    { role: 'worker', at: now - 300, state: 'ready', stalls: 2 },
    { role: 'dlq', at: now - 23000, state: 'degraded' },
    { role: 'scheduler', at: now, state: 'paused' }
  ], now);
  assert.equal(api.state, 'ready');
  assert.equal(worker.stale, 1);
  assert.equal(worker.stalls, 2);
  assert.equal(dlq.state, 'stale');
  assert.equal(scheduler.state, 'paused');
  assert.equal(dispatcher.state, 'missing');
});

test('metrics do not report unavailable sources as zero and expose request latency and rejection counts', () => {
  const metrics = prometheus({ buckets: [0, 1, 1, 1, 1, 1], requests: new Map([['429', 1]]), count: 1, sum: 0.01 },
    { postgres: null, queues: null, heartbeats: null });
  assert.match(metrics, /orqestra_http_rate_limit_rejections_total 1/);
  assert.match(metrics, /orqestra_http_request_duration_seconds_count 1/);
  assert.match(metrics, /orqestra_observation_available\{source="postgres"\} 0/);
  assert.doesNotMatch(metrics, /orqestra_queue_jobs/);
});
