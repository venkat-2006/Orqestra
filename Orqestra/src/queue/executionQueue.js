const Redis = require('ioredis');
const { Queue } = require('bullmq');
const logger = require('../observability/logger');
const { MAX_JOB_ATTEMPTS, JOB_BACKOFF } = require('../reliability/failurePolicy');

const executionQueueName = 'workflow-execution';

function createExecutionPublisher(redisOptions = { host: '127.0.0.1', port: 6380 }, prefix = 'bull') {
  const connection = new Redis({
    ...redisOptions,
    lazyConnect: true,
    connectTimeout: 2000,
    commandTimeout: 3000,
    maxRetriesPerRequest: 1,
    enableOfflineQueue: false,
    retryStrategy: () => null
  });
  connection.on('error', () => {});
  let queue;

  return {
    async publish(intent) {
      if (!queue) {
        await connection.connect();
        queue = new Queue(executionQueueName, {
          connection,
          prefix,
          defaultJobOptions: {
            attempts: MAX_JOB_ATTEMPTS,
            backoff: JOB_BACKOFF,
            removeOnComplete: false,
            removeOnFail: false
          }
        });
        queue.on('error', () => logger.error('Execution queue publisher error'));
      }
      const data = {
        executionId: intent.execution_id,
        workflowId: intent.workflow_id,
        userId: intent.user_id
      };
      await queue.add('execute-workflow', data, { jobId: intent.queue_job_id });
      const job = await queue.getJob(intent.queue_job_id);
      if (job?.name !== 'execute-workflow' ||
          job.data.executionId !== data.executionId || job.data.workflowId !== data.workflowId ||
          job.data.userId !== data.userId) {
        throw new Error('Execution queue evidence did not match dispatch intent');
      }
    },

    async close() {
      try {
        if (queue) await queue.close();
      } finally {
        connection.disconnect();
      }
    }
  };
}

module.exports = { createExecutionPublisher, executionQueueName };
