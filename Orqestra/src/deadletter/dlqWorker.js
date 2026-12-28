const { Worker, UnrecoverableError } = require('bullmq');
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
  const worker = new Worker(deadLetterQueueName, consumeNotice, { connection, maxStalledCount: 1, maxStartedAttempts: 5 });
  worker.on('error', () => logger.error('DLQ worker error'));
  let stopping;
  const shutdown = async () => {
    try {
      await worker.close();
    } finally {
      connection.disconnect();
      await require('../config/db').end();
    }
  };
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.once(signal, () => { stopping ??= shutdown().catch(() => { process.exitCode = 1; }); });
  }
  logger.info('DLQ worker started');
}

module.exports = { consumeNotice };
