const { Worker } =
  require('bullmq');

const connection =
  require('../queue/redis');

const logger =
  require('../observability/logger');

const worker =
  new Worker(
    'dead-letter-queue',

    async (job) => {

      logger.error({
        executionId:
          job.data.executionId,

        workflowId:
          job.data.workflowId,

        reason:
          job.data.reason

      },
      'Execution moved to DLQ');

    },

    {
      connection
    }
  );

logger.info(
  'DLQ Worker Started'
);