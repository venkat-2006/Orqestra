const Fastify = require('fastify');
const { handleError } = require('./utils/httpErrors');
const { readApiRateLimits } = require('./config/apiRateLimits');
const { createRateRedis, createDistributedLimits, registerHealth } = require('./plugins/apiRateLimits');

function createApi(config = readApiRateLimits()) {
  const app = Fastify({ trustProxy: false });
  const redis = createRateRedis();
  let globalLimit;

  app.setErrorHandler(handleError);
  app.addHook('onClose', async () => redis.disconnect());
  app.addHook('onRequest', async (req, reply) => {
    if (!req.routeOptions.config?.apiLiveness) await globalLimit(req, reply);
  });
  app.register(async health => registerHealth(health, redis, config));
  app.register(async api => {
    const limits = await createDistributedLimits(api, redis, config);
    globalLimit = limits.ip;
    api.decorate('apiLimits', limits);
    await api.register(require('./plugins/auth'));
    await api.register(require('./modules/auth/auth.routes'), { prefix: '/auth' });
    await api.register(require('./modules/workflow/workflow.routes'), { prefix: '/workflows' });
    await api.register(require('./modules/execution/execution.routes'), { prefix: '/executions' });

    api.get('/protected', { preHandler: [api.authenticate, limits.user] }, async req => ({
      message: 'You are authenticated', user: req.user
    }));
  });
  return app;
}

module.exports = { createApi };
