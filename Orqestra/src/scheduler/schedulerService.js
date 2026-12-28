const { readPort } = require('../config/env');
readPort('SCHEDULER_HEALTH_PORT', 4002);
const logger = require('../observability/logger');
const workflowModel = require('../modules/workflow/workflow.model');
const { acceptOccurrence } = require('../modules/execution/executionDispatch');

async function pollScheduler() {
  const workflows = await workflowModel.getDueCronWorkflows();
  for (const workflow of workflows) {
    try {
      const executionId = await acceptOccurrence(workflow.id, workflow.occurrence);
      if (executionId !== null) {
        logger.info({ executionId, workflowId: workflow.id }, 'Scheduled execution accepted');
      }
    } catch {
      logger.error({ workflowId: workflow.id }, 'Scheduler failed to accept occurrence');
    }
  }
}

if (require.main === module) {
  let polling = false;
  setInterval(async () => {
    if (polling) return;
    polling = true;
    try {
      await pollScheduler();
    } catch {
      logger.error('Scheduler poll failed');
    } finally {
      polling = false;
    }
  }, 10000);
  require('./schedulerHealth');
  logger.info('Scheduler started');
}

module.exports = { pollScheduler };
