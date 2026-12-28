const { failureDetails } = require('./eligibility');

function decide(execution, evidence) {
  if (execution.lease_active) return null;
  if (execution.status === 'failed' && failureDetails(execution.failure_code)) {
    return { code: execution.failure_code, finalize: false };
  }
  if (!evidence) return null;
  if (execution.status === 'success') {
    return evidence.state === 'failed' ? { code: 'queue_outcome_conflict', finalize: false } : null;
  }
  if (execution.status === 'failed') return null;

  if (evidence.state === 'failed') {
    return { code: failureDetails(evidence.code) ? evidence.code : 'queue_delivery_failed', finalize: true };
  }
  if (evidence.state === 'corrupt') return { code: 'invalid_execution', finalize: true };
  if (evidence.state === 'completed') return { code: 'queue_outcome_conflict', finalize: true };
  if (['missing', 'unknown'].includes(evidence.state) && !execution.dispatch_active &&
      (!execution.dispatch_exists || (execution.dispatch_old &&
        (execution.published_at || execution.attempts_started > 0 || execution.has_checkpoints ||
          execution.status === 'running')))) {
    return { code: 'queue_evidence_missing', finalize: true };
  }
  return null;
}

module.exports = { decide };
