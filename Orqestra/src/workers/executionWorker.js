const { readPort } = require('../config/env');
readPort('WORKER_HEALTH_PORT', 4001);
const logger = require('../observability/logger');
const { UnrecoverableError } = require('bullmq');
const { QueueWorker } = require('../queue/worker');

const executionModel = require('../modules/execution/execution.model');
const workflowModel = require('../modules/workflow/workflow.model');
const { executeDAGWorkflow } = require('../engine/dag/dagExecutor');
const { isManagedDelivery, processManagedDelivery } = require('./managedDelivery');
const { MAX_JOB_ATTEMPTS, MAX_STALLED_RECOVERIES } = require('../reliability/failurePolicy');
const connection = require('../queue/redis');
const { executionQueueName } = require('../queue/executionQueue');
const { redisPrefix } = require('../queue/redisConfig');
const prefix = redisPrefix();
const stalledInterval = Number(process.env.WORKER_STALLED_INTERVAL_MS ?? 30000);
if (!Number.isInteger(stalledInterval) || stalledInterval < 1000 || stalledInterval > 60000) {
  throw new Error('WORKER_STALLED_INTERVAL_MS must be between 1000 and 60000');
}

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

const worker = new QueueWorker(executionQueueName, processExecution, {
  connection,
  prefix,
  stalledInterval,
  concurrency: 5,
  maxStalledCount: MAX_STALLED_RECOVERIES,
  maxStartedAttempts: MAX_JOB_ATTEMPTS
});

worker.on('error', () => logger.error('Execution worker error'));
logger.info('Execution worker started');

const health = require('./workerHealth');
if (require.main === module) {
  const { startHeartbeat } = require('../observability/heartbeat');
  const heartbeat = startHeartbeat('worker', () => ({ state: worker.isRunning() && connection.status === 'ready' ? 'ready' : 'degraded' }));
  worker.on('stalled', executionJobId => {
    heartbeat.stalled();
    logger.warn({ executionJobId: /^execution-\d+$/.test(executionJobId) ? executionJobId : undefined }, 'Execution delivery stalled');
  });
  worker.on('error', () => heartbeat.failure());
  require('../config/shutdown').onShutdown(async () => {
    try {
      await worker.close();
    } finally {
      connection.disconnect();
      await Promise.all([health.close(), heartbeat.close(), require('../config/db').end()]);
    }
  });
}
