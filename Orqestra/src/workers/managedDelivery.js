const { UnrecoverableError } = require('bullmq');
const { executeManagedJob } = require('../engine/dag/managedExecutor');
const { classifyFailure, outcomeFailure, lastDelivery } = require('../reliability/failurePolicy');

function isManagedDelivery(job) {
  return job.name === 'execute-workflow' && job.id === 'execution-' + job.data?.executionId;
}

async function processManagedDelivery(job) {
  try {
    const outcome = await executeManagedJob(job, { finalDelivery: lastDelivery(job) });
    if (!outcome.success) throw outcomeFailure(outcome.failureCode);
    return;
  } catch (error) {
    const failure = classifyFailure(error);
    if (['retry', 'fencing'].includes(failure.kind) && !lastDelivery(job)) throw failure;
    const code = failure.kind === 'retry' ? 'infrastructure_retry_exhausted' : failure.code;
    const terminal = new UnrecoverableError(code);
    terminal.cause = failure;
    throw terminal;
  }
}

module.exports = { isManagedDelivery, processManagedDelivery };
