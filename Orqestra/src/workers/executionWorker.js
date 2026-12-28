const { readPort } = require('../config/env');
readPort('WORKER_HEALTH_PORT', 4001);
const logger = require('../observability/logger');
const { Worker, UnrecoverableError } = require('bullmq');

const executionModel = require('../modules/execution/execution.model');
const workflowModel = require('../modules/workflow/workflow.model');
const { executeDAGWorkflow } = require('../engine/dag/dagExecutor');
const { isManagedDelivery, processManagedDelivery } = require('./managedDelivery');
const { MAX_JOB_ATTEMPTS, MAX_STALLED_RECOVERIES } = require('../reliability/failurePolicy');
const connection = require('../queue/redis');
const { executionQueueName } = require('../queue/executionQueue');

async function processExecution(job) {
  if (isManagedDelivery(job)) return processManagedDelivery(job);

  job.discard();
  // BullMQ stall settings apply to the whole queue, so fence legacy redelivery
  // before touching PostgreSQL or starting any actions.
  if (job.attemptsStarted > 1) throw new UnrecoverableError('legacy_replay_disabled');

  const { executionId, workflowId, userId } = job.data;
  let running;
  try {
    running = await executionModel.markExecutionRunning(executionId, workflowId, userId);
  } catch {
    throw new UnrecoverableError('legacy_claim_failed');
  }
  if (!running) throw new UnrecoverableError('invalid_execution');

  try {
    const workflow = await workflowModel.getWorkflowById(workflowId, userId);
    const outcome = await executeDAGWorkflow(workflow.config, executionId);
    if (outcome.success) {
      await executionModel.markExecutionComplete(executionId);
      return;
    }
  } catch {
    // Legacy executions cannot safely resume. Preserve their terminal evidence.
  }
  await executionModel.markExecutionFailed(executionId).catch(() => {});
  throw new UnrecoverableError('legacy_execution_failed');
}

const worker = new Worker(executionQueueName, processExecution, {
  connection,
  concurrency: 5,
  maxStalledCount: MAX_STALLED_RECOVERIES,
  maxStartedAttempts: MAX_JOB_ATTEMPTS
});

worker.on('error', () => logger.error('Execution worker error'));
logger.info('Execution worker started');

require('./workerHealth');
