const { readPort } = require('../config/env');
readPort('WORKER_HEALTH_PORT', 4001);
const logger = require('../observability/logger');
const { Worker, UnrecoverableError } = require('bullmq');

const executionModel = require('../modules/execution/execution.model');
const workflowModel = require('../modules/workflow/workflow.model');

const {
  executeDAGWorkflow
} = require('../engine/dag/dagExecutor');
const connection = require('../queue/redis');
const { executionQueueName } = require('../queue/executionQueue');

const worker = new Worker(
  executionQueueName,
  async (job) => {
    // Checkpointing is needed before a failed or stalled job may run again.
    job.discard();

    const {
      executionId,
      workflowId,
      userId
    } = job.data;

    const running = await executionModel.markExecutionRunning(executionId, workflowId, userId, job.id);
    if (!running) {
      throw new UnrecoverableError('Execution job does not match an owned workflow execution');
    }

    logger.info({
      executionId,
      workflowId,
      userId
    }, 'Execution started');

    try {

      const config = running.execution_version === 1
        ? running.workflow_snapshot
        : (await workflowModel.getWorkflowById(workflowId, userId)).config;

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
