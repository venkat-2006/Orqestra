const Fastify = require('fastify');
const { randomUUID } = require('node:crypto');
const { handleError } = require('./utils/httpErrors');
const { readApiRateLimits } = require('./config/apiRateLimits');
const { createDistributedLimits } = require('./plugins/apiRateLimits');
const { createBoundedRedis } = require('./queue/boundedRedis');
const { startHeartbeat } = require('./observability/heartbeat');
const { observeHttp } = require('./observability/httpMetrics');
const { registerDiagnostics, opsSettings } = require('./observability/routes');
const { dashboardEnabled, registerDashboard } = require('./dashboard');
const openapi = require('../docs/openapi.json');

function createApi(config = readApiRateLimits()) {
  const settings = opsSettings();
  const app = Fastify({ trustProxy: false, requestIdHeader: false, genReqId: () => randomUUID() });
  const redis = createBoundedRedis();
  const metrics = observeHttp(app);
  const heartbeat = startHeartbeat('api', () => ({ state: 'ready' }), redis, false);
  let globalLimit;

  app.setErrorHandler(handleError);
  app.addHook('onClose', async () => { await heartbeat.close(); redis.disconnect(); });
  app.addHook('onRequest', async (req, reply) => {
    reply.header('X-Request-Id', req.id);
    if (!req.routeOptions.config?.apiLiveness) await globalLimit(req, reply);
  });
  app.register(async health => registerDiagnostics(health, redis, config, metrics, settings));
  if (dashboardEnabled()) app.register(dashboard => registerDashboard(dashboard, config));
  app.register(async api => {
    const limits = await createDistributedLimits(api, redis, config);
    globalLimit = limits.ip;
    api.decorate('apiLimits', limits);
    await api.register(require('./plugins/auth'));
    await api.register(require('./modules/auth/auth.routes'), { prefix: '/auth' });
    await api.register(require('./modules/workflow/workflow.routes'), { prefix: '/workflows' });
    await api.register(require('./modules/execution/execution.routes'), { prefix: '/executions' });
    api.get('/openapi.json', async () => openapi);

    api.get('/protected', { preHandler: [api.authenticate, limits.user] }, async req => ({
      message: 'You are authenticated', user: req.user
    }));
  });
  return app;
}

module.exports = { createApi };
