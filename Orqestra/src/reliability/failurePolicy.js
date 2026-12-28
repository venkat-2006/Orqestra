const MAX_JOB_ATTEMPTS = 5;
const MAX_STALLED_RECOVERIES = 1;
const JOB_BACKOFF = { type: 'exponential', delay: 1000 };
const transientCodes = new Set([
  'ECONNREFUSED', 'ECONNRESET', 'ECONNABORTED', 'ETIMEDOUT', 'EPIPE', 'EHOSTUNREACH',
  'ENETUNREACH', 'EAI_AGAIN', '40001', '40P01', '55P03', '53300', '57P01', '57P02', '57P03'
]);
// pg and pg-pool do not assign codes to these connection-close and pool timeout errors.
const uncodedPgConnectionErrors = new Set([
  'Connection terminated unexpectedly', 'Connection terminated due to connection timeout',
  'timeout exceeded when trying to connect'
]);

const outcomes = Object.freeze({
  invalid_execution: 'invalid',
  invalid_workflow_snapshot: 'invalid',
  step_failed: 'workflow',
  external_outcome_uncertain: 'uncertain',
  processor_budget_exhausted: 'exhausted',
  infrastructure_retry_exhausted: 'exhausted',
  internal_failure: 'internal'
});

class ExecutionError extends Error {
  constructor(code, kind, { cause } = {}) {
    super(code, { cause });
    this.code = code;
    this.kind = kind;
  }
}

function classifyFailure(error) {
  if (error instanceof ExecutionError) return error;
  const code = error?.code;
  if (transientCodes.has(code) || (typeof code === 'string' && /^08[A-Z0-9]{3}$/.test(code)) ||
      (!code && error instanceof Error && uncodedPgConnectionErrors.has(error.message))) {
    return new ExecutionError('transient_infrastructure', 'retry', { cause: error });
  }
  return new ExecutionError('internal_failure', 'internal', { cause: error });
}

function outcomeFailure(code) {
  return Object.hasOwn(outcomes, code)
    ? new ExecutionError(code, outcomes[code])
    : new ExecutionError('internal_failure', 'internal');
}

function lastDelivery(job) {
  return job.attemptsStarted >= MAX_JOB_ATTEMPTS ||
    job.attemptsMade + 1 >= Math.min(job.opts?.attempts ?? MAX_JOB_ATTEMPTS, MAX_JOB_ATTEMPTS);
}

module.exports = { MAX_JOB_ATTEMPTS, MAX_STALLED_RECOVERIES, JOB_BACKOFF,
  ExecutionError, classifyFailure, outcomeFailure, lastDelivery };
