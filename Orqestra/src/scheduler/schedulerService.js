const { readPort } = require('../config/env');
readPort('SCHEDULER_HEALTH_PORT', 4002);
const logger = require('../observability/logger');
const { CronExpressionParser } = require('cron-parser');

const workflowModel = require('../modules/workflow/workflow.model');
const executionModel = require('../modules/execution/execution.model');
const executionQueue = require('../queue/executionQueue');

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

    } catch {

      logger.error({
        workflowId: workflow.id
      }, 'Scheduler failed to queue workflow');
    }
  }
}

setInterval(() => {
  pollScheduler().catch(() => logger.error('Scheduler poll failed'));
}, 10000);

logger.info('Scheduler started');

// Boots a tiny standalone Fastify app on a separate port so the scheduler
// process has its own /scheduler-health endpoint, independent of the API
// and the worker.
require('./schedulerHealth');
