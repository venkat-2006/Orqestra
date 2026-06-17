const { CronExpressionParser } = require('cron-parser');

const workflowModel = require('../modules/workflow/workflow.model');
const executionModel = require('../modules/execution/execution.model');
const executionQueue = require('../queue/executionQueue');

const logger = require('../observability/logger');

async function pollScheduler() {
  logger.info('Scheduler poll started');

  const workflows = await workflowModel.getDueCronWorkflows();

  logger.info({
    dueCount: workflows.length
  }, 'Due workflows fetched');

  for (const workflow of workflows) {
    try {
      const execution = await executionModel.createExecution(
        workflow.id,
        workflow.user_id
      );

      await executionModel.markExecutionQueued(
        execution.id
      );

      await executionQueue.add('execute-workflow', {
        executionId: execution.id,
        workflowId: workflow.id,
        userId: workflow.user_id
      });

      logger.info({
        executionId: execution.id,
        workflowId: workflow.id,
        userId: workflow.user_id
      }, 'Execution queued by scheduler');

      const interval = CronExpressionParser.parse(
        workflow.cron_expression
      );
      const nextRun = interval.next().toDate();

      await workflowModel.updateNextRun(
        workflow.id,
        nextRun
      );

    } catch (err) {

      logger.error({
        workflowId: workflow.id,
        error: err.message
      }, 'Scheduler failed to queue workflow');
    }
  }
}

setInterval(pollScheduler, 10000);

logger.info('Scheduler started');

// Boots a tiny standalone Fastify app on a separate port so the scheduler
// process has its own /scheduler-health endpoint, independent of the API
// and the worker.
require('./schedulerHealth');