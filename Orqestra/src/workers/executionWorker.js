const { Worker } = require('bullmq');
const connection = require('../queue/redis');

const executionModel = require('../modules/execution/execution.model');
const workflowModel = require('../modules/workflow/workflow.model');

const {
  executeDAGWorkflow
} = require('../engine/dag/dagExecutor');

const logger = require('../observability/logger');

const worker = new Worker(
  'workflow-execution',
  async (job) => {

    const {
      executionId,
      workflowId,
      userId
    } = job.data;

    logger.info({
      executionId,
      workflowId,
      userId
    }, 'Execution started');

    await executionModel.markExecutionRunning(
      executionId
    );

    try {

      const workflow =
        await workflowModel.getWorkflowById(
          workflowId,
          userId
        );

      const result = await executeDAGWorkflow(
        workflow.config,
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

    } catch (err) {

      const failed = await executionModel.markExecutionFailed(
        executionId
      );

      logger.error({
        executionId,
        error: err.message,
        durationMs: failed ? failed.duration_ms : null
      }, 'Execution failed');
    }
  },
  {
    connection,
    concurrency: 5
  }
);

logger.info('Execution worker started');

// Boots a tiny standalone Fastify app on a separate port so the worker
// process has its own /worker-health endpoint, independent of the API.
require('./workerHealth');