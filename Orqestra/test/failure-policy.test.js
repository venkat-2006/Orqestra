const assert = require('node:assert/strict');
const { test } = require('node:test');
const { Backoffs } = require('bullmq');
const { classifyFailure, outcomeFailure, lastDelivery, JOB_BACKOFF,
  MAX_JOB_ATTEMPTS, MAX_STALLED_RECOVERIES } = require('../src/reliability/failurePolicy');

test('infrastructure, worker fencing, business and unknown failures use distinct safe codes', () => {
  for (const code of ['08006', '40001', '40P01', '57P01', 'ECONNRESET']) {
    const cause = Object.assign(new Error('private fixture detail'), { code });
    const failure = classifyFailure(cause);
    assert.equal(failure.kind, 'retry');
    assert.equal(failure.message, 'transient_infrastructure');
    assert.equal(failure.cause, cause);
  }
  const other = new Error('private fixture detail');
  assert.equal(classifyFailure(other).code, 'internal_failure');
  assert.equal(outcomeFailure('external_outcome_uncertain').kind, 'uncertain');
  assert.equal(outcomeFailure('invalid_workflow_snapshot').kind, 'invalid');
  assert.equal(outcomeFailure('step_failed').kind, 'workflow');
  assert.equal(outcomeFailure('processor_budget_exhausted').kind, 'exhausted');
  assert.equal(outcomeFailure('untrusted failure detail').message, 'internal_failure');
});

test('installed BullMQ exponential policy yields the four delays and caps started deliveries', () => {
  assert.equal(MAX_JOB_ATTEMPTS, 5);
  assert.equal(MAX_STALLED_RECOVERIES, 1);
  assert.deepEqual([1, 2, 3, 4].map(n => Backoffs.calculate(JOB_BACKOFF, n)), [1000, 2000, 4000, 8000]);
  assert.equal(lastDelivery({ attemptsStarted: 4, attemptsMade: 2 }), false);
  assert.equal(lastDelivery({ attemptsStarted: 5, attemptsMade: 2 }), true);
  assert.equal(lastDelivery({ attemptsStarted: 5, attemptsMade: 4, opts: { attempts: 5 } }), true);
});
