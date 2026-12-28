const eligible = Object.freeze({
  infrastructure_retry_exhausted: ['infrastructure', 'Infrastructure retry budget exhausted'],
  processor_budget_exhausted: ['infrastructure', 'Processor start budget exhausted'],
  terminal_stall: ['stalled', 'BullMQ stopped recovering a stalled delivery'],
  external_outcome_uncertain: ['external', 'External action outcome requires review'],
  internal_failure: ['internal', 'Execution failed internally'],
  invalid_workflow_snapshot: ['invalid', 'Managed workflow snapshot could not be executed'],
  invalid_execution: ['invalid', 'Managed execution identity or queue state is inconsistent'],
  queue_evidence_missing: ['delivery', 'Managed delivery evidence is missing or indeterminate'],
  queue_delivery_failed: ['delivery', 'Queue delivery ended before PostgreSQL finalized the execution'],
  queue_outcome_conflict: ['conflict', 'Queue state conflicts with the PostgreSQL execution outcome']
});

function failureDetails(code) {
  if (!Object.hasOwn(eligible, code)) return null;
  const [category, summary] = eligible[code];
  return { category, summary };
}

function queueFailureCode(reason) {
  if (reason === 'job stalled more than allowable limit') return 'terminal_stall';
  if (reason === 'job started more than allowable limit') return 'processor_budget_exhausted';
  return failureDetails(reason) ? reason : 'queue_delivery_failed';
}

module.exports = { failureDetails, queueFailureCode };
