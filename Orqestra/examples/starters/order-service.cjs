const { createHash, timingSafeEqual } = require('node:crypto');
const { OrqestraApiError, OrqestraClient } = require('../../sdk');

const digest = value => createHash('sha256').update(value).digest();

function orderHandler({ client, workflowId, ingressToken }) {
  if (typeof ingressToken !== 'string' || !/^[A-Za-z0-9_-]{32,256}$/.test(ingressToken)) {
    throw new TypeError('Set a private starter ingress token');
  }
  const expected = digest('Bearer ' + ingressToken);
  return async (req, res) => {
    if (!timingSafeEqual(digest(req.get('authorization') ?? ''), expected)) return res.sendStatus(401);
    const { event_id, order_id, total_cents } = req.body ?? {};
    if (typeof event_id !== 'string' || !/^[A-Za-z0-9_-]{1,96}$/.test(event_id) ||
        typeof order_id !== 'string' || !/^[A-Za-z0-9_-]{1,96}$/.test(order_id) ||
        !Number.isSafeInteger(total_cents) || total_cents < 0 || total_cents > 100000000) return res.sendStatus(400);
    try {
      const receipt = await client.triggerWorkflow(workflowId, {
        idempotencyKey: 'paid-order-' + event_id,
        inputs: { order_id, total_cents }
      });
      return res.status(202).json({ execution_id: receipt.execution_id });
    } catch (error) {
      if (error instanceof OrqestraApiError && [409, 429].includes(error.status)) {
        if (error.retryAfterSeconds !== null) res.set('Retry-After', String(error.retryAfterSeconds));
        return res.sendStatus(error.status);
      }
      return res.sendStatus(503);
    }
  };
}

if (require.main === module) {
  const app = require('express')();
  if (!process.env.ORQESTRA_API_KEY) throw new Error('Set ORQESTRA_API_KEY in the private environment');
  const client = new OrqestraClient({ origin: process.env.ORQESTRA_API_URL ?? 'http://127.0.0.1:3001',
    apiKey: process.env.ORQESTRA_API_KEY });
  const workflowId = process.env.ORQESTRA_WORKFLOW_ID;
  if (!workflowId || !/^\d{1,10}$/.test(workflowId)) throw new Error('Set a numeric workflow ID');
  app.disable('x-powered-by');
  app.post('/events/paid', require('express').json({ limit: '8kb' }),
    orderHandler({ client, workflowId, ingressToken: process.env.STARTER_INGRESS_TOKEN }));
  app.use((error, _req, res, _next) => res.sendStatus(error.status === 413 ? 413 : 400));
  app.listen(3100, '127.0.0.1', () => console.log('Order fixture listening on http://127.0.0.1:3100'));
}

module.exports = { orderHandler };
