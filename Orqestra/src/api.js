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
const { profile, readFlag, trustedLoopbackProxy } = require('./config/env');
const { settings: oauthSettings } = require('./modules/auth/oauthProvider');
const alerts = require('./modules/execution/executionAlerts');

function createApi(config = readApiRateLimits(), { oauthFetch } = {}) {
  const settings = opsSettings();
  const registration = readFlag('API_SIGNUP_ENABLED', profile() !== 'production');
  const proxy = readFlag('API_TRUST_LOOPBACK_PROXY', false);
  const oauth = oauthSettings();
  const alertOrigin = alerts.settings();
  const app = Fastify({
    trustProxy: proxy ? trustedLoopbackProxy : false,
    requestIdHeader: false,
    genReqId: () => randomUUID(),
    connectionTimeout: 30000,
    requestTimeout: 15000,
    keepAliveTimeout: 10000
  });
  const redis = createBoundedRedis();
  const metrics = observeHttp(app);
  const heartbeat = startHeartbeat('api', () => ({ state: 'ready' }), redis, false);
  let globalLimit;

  app.setErrorHandler(handleError);
  app.addHook('onClose', async () => { await heartbeat.close(); redis.disconnect(); });
  app.addHook('onRequest', async (req, reply) => {
    reply.header('X-Request-Id', req.id);
    reply.header('Cache-Control', 'no-store');
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Referrer-Policy', 'no-referrer');
    if (!req.routeOptions.config?.apiLiveness) await globalLimit(req, reply);
  });
  app.register(async health => registerDiagnostics(health, redis, config, metrics, settings));
  if (dashboardEnabled()) app.register(dashboard => registerDashboard(dashboard, config));
  app.register(async api => {
    const limits = await createDistributedLimits(api, redis, config);
    globalLimit = limits.ip;
    api.decorate('apiLimits', limits);
    await api.register(require('./plugins/auth'), { oauth });
    await api.register(require('./modules/auth/auth.routes'), { prefix: '/auth', registration, oauth });
    await api.register(require('./modules/auth/oauth.routes'), {
      prefix: '/auth', config: oauth, redis, registration, fetcher: oauthFetch
    });
    await api.register(require('./modules/auth/apiKey.routes'), { prefix: '/api-keys' });
    await api.register(require('./modules/auth/workflowCredentials').routes, { prefix: '/credentials' });
    await api.register(require('./modules/workflow/workflow.routes'), { prefix: '/workflows' });
    const webhooks = require('./modules/workflow/webhook.routes');
    await api.register(webhooks.management, { prefix: '/workflows' });
    await api.register(webhooks.deliveries, { prefix: '/hooks', redis });
    await api.register(require('./modules/execution/execution.routes'), { prefix: '/executions' });
    await api.register(alerts.routes, { prefix: '/execution-alerts', origin: alertOrigin });
    api.get('/openapi.json', async () => openapi);

    api.get('/protected', { preHandler: [api.authenticate, limits.user] }, async req => ({
      message: 'You are authenticated', user: req.user
    }));
  });
  return app;
}

module.exports = { createApi };
