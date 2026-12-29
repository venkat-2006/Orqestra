const Redis = require('ioredis');
const { redisOptions } = require('./redisConfig');

function createBoundedRedis() {
  const redis = new Redis({ ...redisOptions(), lazyConnect: true, enableOfflineQueue: false,
    connectTimeout: 1000, commandTimeout: 1000, maxRetriesPerRequest: 0,
    autoResendUnfulfilledCommands: false, retryStrategy: attempt => Math.min(100 * attempt, 1000) });
  redis.on('error', () => {});
  redis.connect().catch(() => {});
  return redis;
}

module.exports = { createBoundedRedis };
