const logger = require('../../observability/logger');

async function logAction(step) {
  logger.debug({ stepId: step.id }, 'Log step completed');
  return { message: step.message };
}

module.exports = logAction;
