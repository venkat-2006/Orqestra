const { createQueueSession } = require('../queue/queueSession');
const { MAX_JOB_ATTEMPTS, JOB_BACKOFF } = require('../reliability/failurePolicy');

const deadLetterQueueName = 'dead-letter-queue';
const noticeJobId = executionId => 'dlq-' + executionId;

function matchesNotice(job, executionId) {
  return job?.name === 'execution-failed' && job.id === noticeJobId(executionId) &&
    job.data?.executionId === executionId;
}

function createDeadLetterPublisher(redisOptions, prefix) {
  const session = createQueueSession(redisOptions, prefix);
  return {
    async publish({ execution_id }) {
      const queue = await session.queue(deadLetterQueueName, {
        attempts: MAX_JOB_ATTEMPTS, backoff: JOB_BACKOFF, removeOnComplete: false, removeOnFail: false
      });
      const jobId = noticeJobId(execution_id);
      await queue.add('execution-failed', { executionId: execution_id }, { jobId });
      if (!matchesNotice(await queue.getJob(jobId), execution_id)) {
        throw new Error('DLQ notice evidence did not match the failure record');
      }
    },
    close: session.close
  };
}

module.exports = { deadLetterQueueName, noticeJobId, matchesNotice, createDeadLetterPublisher };
