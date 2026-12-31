const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { orderHandler } = require('../examples/starters/order-service.cjs');
const { OrqestraApiError } = require('../sdk');

test('order receiver binds a synthetic event to a durable receipt and rejects invalid or unauthorized inputs', async () => {
  const ingress = randomBytes(32).toString('hex');
  const calls = [];
  const client = { async triggerWorkflow(id, options) {
    calls.push({ id, ...options });
    if (calls.length === 3) throw new OrqestraApiError(429, '15');
    return { execution_id: 55 };
  } };
  const handler = orderHandler({ client, workflowId: 8, ingressToken: ingress });
  const event = { event_id: 'test-1', order_id: 'fixture-order', total_cents: 1000 };
  async function send(body, authorized = true) {
    const result = {};
    await handler({ body, get: () => authorized ? 'Bearer ' + ingress : null }, {
      status(code) { result.code = code; return this; },
      sendStatus(code) { result.code = code; },
      json(value) { result.body = value; },
      set(name, value) { result[name] = value; }
    });
    return result;
  }
  assert.equal((await send(event, false)).code, 401);
  assert.equal((await send({ ...event, total_cents: -1 })).code, 400);
  assert.deepEqual(await send(event), { code: 202, body: { execution_id: 55 } });
  assert.deepEqual(await send(event), { code: 202, body: { execution_id: 55 } });
  assert.deepEqual(calls, Array(2).fill({ id: 8, idempotencyKey: 'paid-order-test-1',
    inputs: { order_id: 'fixture-order', total_cents: 1000 } }));
  assert.deepEqual(await send(event), { code: 429, 'Retry-After': '15' });
});
