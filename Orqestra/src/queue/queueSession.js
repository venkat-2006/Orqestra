const Redis = require('ioredis');
const { Queue } = require('bullmq');
const logger = require('../observability/logger');
const config = require('./redisConfig');

function createQueueSession(redisOptions = config.redisOptions(), prefix = config.redisPrefix(), readOnly = false) {
  const connection = new Redis({
    ...redisOptions, lazyConnect: true, connectTimeout: 2000, commandTimeout: 3000,
    maxRetriesPerRequest: 1, enableOfflineQueue: false, retryStrategy: () => null
  });
  connection.on('error', () => {});
  const queues = new Map();
  let connected;

  return {
    async queue(name, defaultJobOptions) {
      connected ??= connection.connect();
      await connected;
      if (!queues.has(name)) {
        const queue = new Queue(name, { connection, prefix, defaultJobOptions, skipMetasUpdate: readOnly });
        queue.on('error', () => logger.error('Queue session error'));
        queues.set(name, queue);
      }
      return queues.get(name);
    },

    async close() {
      try {
        await Promise.all([...queues.values()].map(queue => queue.close()));
      } finally {
        connection.disconnect();
      }
    }
  };
}

module.exports = { createQueueSession };
