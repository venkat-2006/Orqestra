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
  const enabled = process.env.SCHEDULER_ENABLED ?? 'true';
  if (!['true', 'false'].includes(enabled)) throw new Error('SCHEDULER_ENABLED must be true or false');
  let polling;
  const timer = enabled === 'true' ? setInterval(() => {
    if (polling) return;
    polling = pollScheduler().catch(() => {
      logger.error('Scheduler poll failed');
    }).finally(() => { polling = null; });
  }, 10000) : null;
  const health = require('./schedulerHealth');
  require('../config/shutdown').onShutdown(async () => {
    clearInterval(timer);
    await polling;
    await Promise.all([health.close(), require('../config/db').end()]);
  });
  logger.info('Scheduler started');
}

module.exports = { pollScheduler };
