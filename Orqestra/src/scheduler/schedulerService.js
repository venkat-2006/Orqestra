const { readPort, readFlag, profile } = require('../config/env');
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
  const enabled = readFlag('SCHEDULER_ENABLED', profile() !== 'production');
  let polling;
  let lastPoll;
  const heartbeat = require('../observability/heartbeat').startHeartbeat('scheduler', () => ({
    state: !enabled ? 'paused' : lastPoll && Date.now() - lastPoll < 25000 ? 'ready' : 'degraded'
  }));
  const timer = enabled ? setInterval(() => {
    if (polling) return;
    polling = pollScheduler().then(() => { lastPoll = Date.now(); }).catch(() => {
      heartbeat.failure();
      logger.error('Scheduler poll failed');
    }).finally(() => { polling = null; });
  }, 10000) : null;
  const health = require('./schedulerHealth');
  require('../config/shutdown').onShutdown(async () => {
    clearInterval(timer);
    await polling;
    await Promise.all([health.close(), heartbeat.close(), require('../config/db').end()]);
  });
  logger.info('Scheduler started');
}

module.exports = { pollScheduler };
