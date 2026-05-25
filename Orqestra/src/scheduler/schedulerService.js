const { CronExpressionParser } = require('cron-parser');

const workflowModel = require('../modules/workflow/workflow.model');
const executionModel = require('../modules/execution/execution.model');
const executionQueue = require('../queue/executionQueue');

async function pollScheduler() {
  console.log('[SCHEDULER] polling...');

  const workflows = await workflowModel.getDueCronWorkflows();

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

      const interval = CronExpressionParser.parse(
  workflow.cron_expression
);
      const nextRun = interval.next().toDate();

      await workflowModel.updateNextRun(
        workflow.id,
        nextRun
      );

    } catch (err) {
      console.error(err);
    }
  }
}

setInterval(pollScheduler, 10000);

console.log('Scheduler started');