const Redis = require('ioredis');
const { Queue } = require('bullmq');
const logger = require('../observability/logger');

function createQueueSession(redisOptions = { host: '127.0.0.1', port: 6380 }, prefix = 'bull') {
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
        const queue = new Queue(name, { connection, prefix, defaultJobOptions });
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
