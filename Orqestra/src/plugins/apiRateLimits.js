const { createHmac } = require('node:crypto');
const rateLimit = require('@fastify/rate-limit');
const Redis = require('ioredis');
const { getJwtSecret } = require('../config/env');
const { redisOptions, redisPrefix } = require('../queue/redisConfig');
const { HttpError } = require('../utils/httpErrors');

function normalizedAccount(email) {
  return email.trim().normalize('NFKC').toLowerCase();
}

function makeLimiter(app, config, policy, identity) {
  const limit = app.createRateLimit({ ...config[policy], keyGenerator: req => `${policy}:${identity(req)}` });
  return async (req, reply) => {
    let result;
    try {
      result = await limit(req);
    } catch {
      reply.header('Retry-After', 1);
      throw new HttpError(503, 'API rate limiting temporarily unavailable');
    }
    const reset = Math.max(1, result.ttlInSeconds);
    reply.header('RateLimit-Limit', result.max);
    reply.header('RateLimit-Remaining', result.remaining);
    reply.header('RateLimit-Reset', reset);
    if (result.isExceeded) {
      reply.header('Retry-After', reset);
      throw new HttpError(429, 'Too many requests');
    }
  };
}

function createRateRedis() {
  const redis = new Redis({ ...redisOptions(), lazyConnect: true, enableOfflineQueue: false,
    connectTimeout: 1000, commandTimeout: 1000, maxRetriesPerRequest: 0,
    autoResendUnfulfilledCommands: false, retryStrategy: attempt => Math.min(100 * attempt, 1000) });
  redis.on('error', () => {});
  redis.connect().catch(() => {});
  return redis;
}

async function createDistributedLimits(app, redis, config) {
  await app.register(rateLimit, { global: false, redis, nameSpace: `orqestra:api-rate:v1:${redisPrefix()}:` });
  const secret = getJwtSecret();
  const ip = req => req.ip;
  const user = req => req.user.id;
  const account = req => createHmac('sha256', secret).update(normalizedAccount(req.body.email)).digest('hex');
  return {
    ip: makeLimiter(app, config, 'IP', ip),
    user: makeLimiter(app, config, 'USER', user),
    loginIp: makeLimiter(app, config, 'LOGIN_IP', ip),
    loginAccount: makeLimiter(app, config, 'LOGIN_ACCOUNT', account),
    signup: makeLimiter(app, config, 'SIGNUP_IP', ip),
    workflowRead: makeLimiter(app, config, 'WORKFLOW_READ', user),
    workflowWrite: makeLimiter(app, config, 'WORKFLOW_WRITE', user),
    triggerRequest: makeLimiter(app, config, 'TRIGGER_REQUEST', user),
    triggerAdmission: makeLimiter(app, config, 'TRIGGER_ADMISSION', user),
    executionRead: makeLimiter(app, config, 'EXECUTION_READ', user)
  };
}

async function registerHealth(app, redis, config) {
  await app.register(rateLimit, { global: false });
  app.get('/health', { config: { apiLiveness: true }, onRequest: makeLimiter(app, config, 'HEALTH', req => req.ip) }, async () => {
    const available = redis.status === 'ready' && await redis.ping().then(() => true, () => false);
    return { status: 'healthy', rate_limit_redis: available ? 'available' : 'unavailable' };
  });
}

module.exports = { createRateRedis, createDistributedLimits, registerHealth, normalizedAccount };
