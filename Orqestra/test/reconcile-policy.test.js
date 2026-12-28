const { test } = require('node:test');
const assert = require('node:assert/strict');
const { failureDetails, queueFailureCode } = require('../src/deadletter/eligibility');
const { decide } = require('../src/deadletter/reconcilePolicy');

test('eligibility and reconciliation distinguish terminal, missing and unavailable evidence', () => {
  for (const code of ['infrastructure_retry_exhausted','processor_budget_exhausted','terminal_stall',
    'external_outcome_uncertain','internal_failure','invalid_workflow_snapshot','queue_evidence_missing']) {
    assert.ok(failureDetails(code));
  }
  for (const code of ['step_failed','lost_execution_fence','transient_infrastructure','unknown fixture']) {
    assert.equal(failureDetails(code), null);
  }
  assert.equal(queueFailureCode('job stalled more than allowable limit'), 'terminal_stall');
  assert.equal(queueFailureCode('raw fixture detail'), 'queue_delivery_failed');
  const running = { status: 'running', attempts_started: 2, dispatch_exists: true, dispatch_old: true };
  const failed = { state: 'failed', code: 'terminal_stall' };
  assert.equal(decide({ ...running, lease_active: true }, failed), null);
  assert.equal(decide(running, null), null);
  assert.equal(decide(running, { state: 'delayed' }), null);
  assert.deepEqual(decide(running, failed), { code: 'terminal_stall', finalize: true });
  assert.deepEqual(decide(running, { state: 'completed' }), { code: 'queue_outcome_conflict', finalize: true });
  assert.deepEqual(decide({ status: 'success' }, failed), { code: 'queue_outcome_conflict', finalize: false });
  assert.equal(decide({ status: 'failed', failure_code: 'step_failed' }, failed), null);
  assert.equal(decide({ status: 'pending', dispatch_exists: true, dispatch_old: true }, { state: 'missing' }), null);
  assert.deepEqual(decide(running, { state: 'missing' }), { code: 'queue_evidence_missing', finalize: true });
  assert.equal(decide({ ...running, dispatch_active: true }, { state: 'missing' }), null);
});
