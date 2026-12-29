const { UnrecoverableError } = require('bullmq');
const { QueueWorker } = require('../queue/worker');
const logger = require('../observability/logger');
const { deadLetterQueueName, matchesNotice } = require('./deadLetterQueue');
const { receiveFailure } = require('./failure.model');
const { classifyFailure } = require('../reliability/failurePolicy');

async function consumeNotice(job) {
  const id = job.data?.executionId;
  if (!Number.isInteger(id) || id < 1 || id > 2147483647 || !matchesNotice(job, id)) {
    throw new UnrecoverableError('invalid_dlq_notice');
  }
  let receipt;
  try {
    receipt = await receiveFailure(id);
  } catch (error) {
    const failure = classifyFailure(error);
    if (failure.kind === 'retry') throw failure;
    throw new UnrecoverableError(failure.code);
  }
  if (receipt === 'missing') throw new UnrecoverableError('missing_dlq_failure_record');
  if (receipt === 'received') logger.warn({ executionId: id }, 'Dead-letter notice received');
}

if (require.main === module) {
  const connection = require('../queue/redis');
  const prefix = require('../queue/redisConfig').redisPrefix();
  const worker = new QueueWorker(deadLetterQueueName, consumeNotice, { connection, prefix, maxStalledCount: 1, maxStartedAttempts: 5 });
  const heartbeat = require('../observability/heartbeat').startHeartbeat('dlq', () => ({
    state: worker.isRunning() && connection.status === 'ready' ? 'ready' : 'degraded'
  }));
  worker.on('stalled', () => heartbeat.stalled());
  worker.on('error', () => { heartbeat.failure(); logger.error('DLQ worker error'); });
  require('../config/shutdown').onShutdown(async () => {
    try {
      await worker.close();
    } finally {
      connection.disconnect();
      await Promise.all([heartbeat.close(), require('../config/db').end()]);
    }
  });
  logger.info('DLQ worker started');
}

module.exports = { consumeNotice };
