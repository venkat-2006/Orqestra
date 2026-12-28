const { readPort } = require('../config/env');
readPort('WORKER_HEALTH_PORT', 4001);
const logger = require('../observability/logger');
const { Worker, UnrecoverableError } = require('bullmq');

const executionModel = require('../modules/execution/execution.model');
const workflowModel = require('../modules/workflow/workflow.model');

const {
  executeDAGWorkflow
} = require('../engine/dag/dagExecutor');
const { executeManagedJob } = require('../engine/dag/managedExecutor');
const connection = require('../queue/redis');
const { executionQueueName } = require('../queue/executionQueue');

const worker = new Worker(
  executionQueueName,
  async (job) => {
    // Automatic infrastructure retries and stall replay stay disabled until
    // failure classification and reconciliation are in place.
    job.discard();

    const {
      executionId,
      workflowId,
      userId
    } = job.data;

    if (job.id === 'execution-' + executionId) {
      let result;
      try {
        result = await executeManagedJob(job);
      } catch {
        throw new UnrecoverableError('Managed execution could not finish');
      }
      if (!result.success) throw new UnrecoverableError(result.failureCode);
      logger.info({ executionId, workflowId }, 'Managed execution completed');
      return;
    }

    const running = await executionModel.markExecutionRunning(executionId, workflowId, userId);
    if (!running) {
      throw new UnrecoverableError('Execution job does not match an owned workflow execution');
    }

    logger.info({
      executionId,
      workflowId,
      userId
    }, 'Execution started');

    try {

      const config = (await workflowModel.getWorkflowById(workflowId, userId)).config;

      const result = await executeDAGWorkflow(
        config,
        executionId
      );

      // FIX (Phase 6.6 bug): previously this called markExecutionComplete
      // unconditionally, so an execution with a failed step still ended up
      // with status 'success'. Now it branches on dagExecutor's result.
      if (result.success) {

        const completed = await executionModel.markExecutionComplete(
          executionId
        );

        logger.info({
          executionId,
          durationMs: completed ? completed.duration_ms : null
        }, 'Execution completed');

      } else {

        const failed = await executionModel.markExecutionFailed(
          executionId
        );

        logger.error({
          executionId,
          durationMs: failed ? failed.duration_ms : null
        }, 'Execution failed');
      }

    } catch {

      const failed = await executionModel.markExecutionFailed(
        executionId
      );

      logger.error({
        executionId,
        durationMs: failed ? failed.duration_ms : null
      }, 'Execution failed');
    }
  },
  {
    connection,
    concurrency: 5,
    maxStalledCount: 0,
    maxStartedAttempts: 1
  }
);

logger.info('Execution worker started');

// Boots a tiny standalone Fastify app on a separate port so the worker
// process has its own /worker-health endpoint, independent of the API.
require('./workerHealth');
