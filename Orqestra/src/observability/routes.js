const { createHash, timingSafeEqual } = require('node:crypto');
const rateLimit = require('@fastify/rate-limit');
const { makeLimiter } = require('../plugins/apiRateLimits');
const { HttpError, idParams } = require('../utils/httpErrors');
const { createQueueSession } = require('../queue/queueSession');
const { reconcileConfirmedFailure } = require('../deadletter/reconciler');
const logger = require('./logger');
const { readiness, snapshot, unresolved, inspectExecution } = require('./diagnostics');
const { prometheus } = require('./httpMetrics');

const digest = value => createHash('sha256').update(value).digest();

function opsSettings(env = process.env) {
  const token = env.OPS_TOKEN;
  const enabled = env.OPS_RECOVERY_ENABLED ?? 'false';
  if (token && (token.length !== 64 || !/^[a-f0-9]+$/.test(token))) {
    throw new Error('OPS_TOKEN must be 64 lowercase hexadecimal characters');
  }
  if (!['true', 'false'].includes(enabled) || (enabled === 'true' && !token)) {
    throw new Error('OPS_RECOVERY_ENABLED must be true or false and requires OPS_TOKEN when enabled');
  }
  return { tokenDigest: token ? digest(token) : null, recovery: enabled === 'true' };
}

async function registerDiagnostics(app, redis, config, metrics, settings) {
  await app.register(rateLimit, { global: false });
  const local = makeLimiter(app, config, 'HEALTH', req => req.ip);
  const health = { config: { apiLiveness: true }, onRequest: local };
  app.get('/live', health, async () => ({ status: 'alive' }));
  app.get('/health', health, async () => {
    const available = redis.status === 'ready' && await redis.ping().then(() => true, () => false);
    return { status: 'healthy', rate_limit_redis: available ? 'available' : 'unavailable' };
  });
  app.get('/ready', health, async (_, reply) => {
    const dependencies = await readiness(redis);
    const ready = dependencies.postgres && dependencies.redis;
    return reply.code(ready ? 200 : 503).send({ status: ready ? 'ready' : 'not_ready', dependencies });
  });
  if (!settings.tokenDigest) return;

  const operator = async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    const match = /^Bearer ([a-f0-9]{64})$/.exec(req.headers.authorization ?? '');
    if (!match || !timingSafeEqual(digest(match[1]), settings.tokenDigest)) {
      throw new HttpError(401, 'Operator authentication required');
    }
  };
  const authorization = { ...health, preHandler: operator };
  let cached;
  let expiresAt = 0;
  let collecting;
  function collect() {
    if (Date.now() < expiresAt) return Promise.resolve(cached);
    collecting ??= snapshot(redis).then(result => {
      cached = result;
      expiresAt = Date.now() + 3000;
      return result;
    }).finally(() => { collecting = undefined; });
    return collecting;
  }
  const withEvidence = async work => {
    const session = createQueueSession(undefined, undefined, true);
    try { return await work(session); } finally { await session.close(); }
  };
  app.get('/ops/status', authorization, async () => ({ ...await collect(), recovery_enabled: settings.recovery }));
  app.get('/ops/metrics', authorization, async (_, reply) => {
    const status = await collect();
    return reply.type('text/plain; version=0.0.4; charset=utf-8').send(prometheus(metrics(), status));
  });
  app.get('/ops/executions', { ...authorization, schema: { querystring: { type: 'object',
    properties: { after: { type: 'integer', minimum: 0, maximum: 2147483647, default: 0 } } } } }, async req => {
    const rows = await unresolved(req.query.after);
    return { executions: rows, next_after: rows.length === 25 ? rows.at(-1).id : null };
  });
  const executionRoute = { ...authorization, schema: { params: idParams } };
  app.get('/ops/executions/:id', executionRoute, async req => {
    const result = await withEvidence(session => inspectExecution(session, req.params.id));
    if (!result) throw new HttpError(404, 'Managed execution not found');
    return result;
  });
  app.post('/ops/executions/:id/reconcile', executionRoute, async (req, reply) => {
    if (!settings.recovery) throw new HttpError(404, 'Operator reconciliation is disabled');
    const id = req.params.id;
    let result;
    try {
      result = await withEvidence(session => reconcileConfirmedFailure(session, id));
    } catch {
      logger.warn({ requestId: req.id, executionId: id, outcome: 'unavailable' }, 'Operator reconciliation');
      throw new HttpError(503, 'Reconciliation evidence unavailable');
    }
    logger.info({ requestId: req.id, executionId: id, outcome: result }, 'Operator reconciliation');
    if (result === 'not_found') throw new HttpError(404, 'Managed execution not found');
    return reply.code(result === 'retry_later' ? 409 : 200).send({ result });
  });
}

module.exports = { registerDiagnostics, opsSettings };
