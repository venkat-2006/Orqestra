const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { createServer } = require('node:http');
const { test } = require('node:test');
const { OrqestraApiError, OrqestraClient } = require('../sdk');

test('SDK scopes credentials to one origin, uses explicit replay keys and never retries', async t => {
  const calls = [];
  const credential = randomUUID();
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const part of req) body += part;
    calls.push({ path: req.url, method: req.method, headers: req.headers, body });
    if (req.url === '/workflows/1') return res.writeHead(302, { Location: '/unexpected' }).end();
    if (req.url === '/workflows/2') return;
    res.setHeader('Content-Type', 'application/json');
    if (req.url === '/health') return res.end('{"status":"healthy","rate_limit_redis":"available"}');
    res.writeHead(429, { 'Retry-After': '15' }).end(JSON.stringify({ error: credential }));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    server.closeAllConnections();
    return new Promise(resolve => server.close(resolve));
  });
  const origin = 'http://127.0.0.1:' + server.address().port;
  const sdk = new OrqestraClient({ origin, token: credential });
  assert.throws(() => new OrqestraClient({ origin: 'http://example.test' }));
  assert.throws(() => new OrqestraClient({ origin: origin + '/prefix' }));
  assert.throws(() => sdk.getWorkflow('../1'));
  assert.throws(() => sdk.triggerWorkflow(42, { idempotencyKey: 'with spaces' }));
  assert.equal((await sdk.health()).status, 'healthy');
  assert.equal(calls[0].headers.authorization, undefined);
  await assert.rejects(sdk.triggerWorkflow(42, { idempotencyKey: 'order-123', inputs: { orderId: 'order-123' } }), error => {
    assert.ok(error instanceof OrqestraApiError);
    assert.equal(error.status, 429);
    assert.equal(error.retryAfterSeconds, 15);
    assert.ok(!error.message.includes(credential));
    return true;
  });
  const [trigger] = calls.filter(call => call.method === 'POST');
  assert.equal(trigger.path, '/executions/42/trigger');
  assert.equal(trigger.headers.authorization, 'Bearer ' + credential);
  assert.equal(trigger.headers['idempotency-key'], 'order-123');
  assert.deepEqual(JSON.parse(trigger.body), { inputs: { orderId: 'order-123' } });
  await assert.rejects(sdk.getWorkflow(1), TypeError);
  const short = new OrqestraClient({ origin, token: credential, timeoutMs: 500 });
  await assert.rejects(short.getWorkflow(2), { name: 'TimeoutError' });
  assert.deepEqual(calls.map(call => call.path), ['/health', '/executions/42/trigger', '/workflows/1', '/workflows/2']);
});

test('SDK polls reads only, yields terminal failures, and stops on cancellation and deadlines', async t => {
  let reads = 0;
  const server = createServer((req, res) => {
    assert.equal(req.method, 'GET');
    res.setHeader('Content-Type', 'application/json');
    const status = req.url === '/executions/1' && ++reads === 2 ? 'failed' : 'running';
    res.end(JSON.stringify({ execution: { status } }));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const client = new OrqestraClient({ origin: 'http://127.0.0.1:' + server.address().port });
  assert.equal((await client.waitForExecution(1, { intervalMs: 250, deadlineMs: 2000 })).execution.status, 'failed');
  assert.equal(reads, 2);
  await assert.rejects(client.waitForExecution(2, { intervalMs: 250, deadlineMs: 500 }), { name: 'TimeoutError' });
  await assert.rejects(client.waitForExecution(2, { signal: AbortSignal.abort() }), { name: 'AbortError' });
});
