const { randomUUID } = require('node:crypto');
const pool = require('../../config/db');
const transaction = require('../../config/transaction');
const { MAX_STEP_RETRIES } = require('../../reliability/retryManager');
const { MAX_JOB_ATTEMPTS, ExecutionError } = require('../../reliability/failurePolicy');
const { recordFailure } = require('../../deadletter/failure.model');

class LostClaimError extends ExecutionError {
  constructor() {
    super('lost_execution_fence', 'fencing');
  }
}

async function claimExecution({ executionId, workflowId, userId }, jobId) {
  const { rows: [row] } = await pool.query(`
    UPDATE executions
    SET status = 'running', started_at = COALESCE(started_at, NOW()),
        claim_token = $5, claim_expires_at = clock_timestamp() + INTERVAL '30 seconds',
        attempts_started = COALESCE(attempts_started, 0) + 1
    WHERE id = $1 AND workflow_id = $2 AND user_id = $3 AND queue_job_id = $4
      AND execution_version = 1
      AND COALESCE(attempts_started, 0) < $6
      AND (status IN ('pending', 'queued')
        OR (status = 'running' AND claim_expires_at <= clock_timestamp()))
    RETURNING id, workflow_id, user_id, queue_job_id, claim_token, workflow_snapshot, attempts_started
  `, [executionId, workflowId, userId, jobId, randomUUID(), MAX_JOB_ATTEMPTS]);
  return row;
}

async function inspectDelivery({ executionId, workflowId, userId }, jobId, evidence) {
  const keys = [executionId, workflowId, userId, jobId];
  const exhausted = await transaction(async client => {
    const { rows: [row] } = await client.query(`
    UPDATE executions
    SET status = 'failed', failure_code = 'processor_budget_exhausted', finished_at = NOW(),
        duration_ms = EXTRACT(EPOCH FROM (NOW() - started_at)) * 1000,
        claim_token = NULL, claim_expires_at = NULL
    WHERE id = $1 AND workflow_id = $2 AND user_id = $3 AND queue_job_id = $4
      AND execution_version = 1 AND attempts_started >= $5
      AND (status IN ('queued', 'pending') OR
           (status = 'running' AND claim_expires_at <= clock_timestamp()))
    RETURNING id, workflow_id, user_id, queue_job_id, status, failure_code, attempts_started
  `, [...keys, MAX_JOB_ATTEMPTS]);
    if (row) await recordFailure(client, row, row.failure_code, evidence);
    return row;
  });
  if (exhausted) return exhausted;
  return (await pool.query(`
    SELECT status, failure_code,
           EXTRACT(EPOCH FROM (claim_expires_at - clock_timestamp())) * 1000 AS wait_ms
    FROM executions
    WHERE id = $1 AND workflow_id = $2 AND user_id = $3 AND queue_job_id = $4
      AND execution_version = 1
  `, keys)).rows[0];
}

function recordAttemptFailure(claim, failure, finalDelivery) {
  const retry = failure.kind === 'retry' && !finalDelivery && claim.attempts_started < MAX_JOB_ATTEMPTS;
  const code = retry || failure.kind !== 'retry' ? failure.code : 'infrastructure_retry_exhausted';
  return withClaim(claim, async client => {
    await client.query(`
    UPDATE executions
    SET status = CASE WHEN $2 THEN 'queued' ELSE 'failed' END,
        failure_code = $3,
        finished_at = CASE WHEN $2 THEN NULL ELSE NOW() END,
        duration_ms = CASE WHEN $2 THEN NULL ELSE EXTRACT(EPOCH FROM (NOW() - started_at)) * 1000 END,
        claim_token = NULL, claim_expires_at = NULL
    WHERE id = $1
  `, [claim.id, retry, code]);
    if (!retry) await recordFailure(client, claim, code, claim.queueEvidence);
  });
}

async function renewClaim(claim) {
  await withClaim(claim, client => client.query(
    "UPDATE executions SET claim_expires_at = clock_timestamp() + INTERVAL '30 seconds' WHERE id = $1",
    [claim.id]
  ));
}

function withClaim(claim, work) {
  return transaction(async client => {
    const authority = await client.query(`
      SELECT id FROM executions
      WHERE id = $1 AND claim_token = $2 AND status = 'running'
      FOR UPDATE
    `, [claim.id, claim.claim_token]);
    if (!authority.rowCount) throw new LostClaimError();
    const { rows: [lease] } = await client.query(
      'SELECT claim_expires_at > clock_timestamp() AS current FROM executions WHERE id = $1',
      [claim.id]
    );
    if (!lease.current) throw new LostClaimError();
    return work(client);
  });
}

function loadCheckpoints(claim, steps) {
  return withClaim(claim, async client => {
    await client.query(`
      INSERT INTO execution_steps (execution_id, step_id, step_type, status, checkpoint_key)
      SELECT $1, step.id, step.type, 'pending', step.id
      FROM jsonb_to_recordset($2) AS step(id text, type text)
      ON CONFLICT (execution_id, checkpoint_key) WHERE checkpoint_key IS NOT NULL DO NOTHING
    `, [claim.id, JSON.stringify(steps.map(({ id, type }) => ({ id, type })))]);
    const { rows } = await client.query(`
      SELECT checkpoint_key, status, output, retry_count, action_started_at,
             action_idempotency_key, action_replay_until, action_contract_id
      FROM execution_steps WHERE execution_id = $1 AND checkpoint_key IS NOT NULL
    `, [claim.id]);
    return new Map(rows.map(row => [row.checkpoint_key, row]));
  });
}

function startAction(claim, stepId, contractId) {
  return withClaim(claim, async client => {
    const { rows: [row] } = await client.query(`
      UPDATE execution_steps
      SET status = 'running',
          retry_count = COALESCE(retry_count, 0) + CASE WHEN action_started_at IS NULL THEN 0 ELSE 1 END,
          started_at = COALESCE(started_at, NOW()),
          action_started_at = clock_timestamp(),
          action_idempotency_key = CASE WHEN action_started_at IS NULL THEN $3 ELSE action_idempotency_key END,
          action_contract_id = CASE WHEN action_started_at IS NULL THEN $5 ELSE action_contract_id END,
          action_replay_until = CASE WHEN action_started_at IS NULL AND $3::uuid IS NOT NULL
            THEN clock_timestamp() + INTERVAL '24 hours' ELSE action_replay_until END
      WHERE execution_id = $1 AND checkpoint_key = $2 AND status IN ('pending', 'running')
        AND COALESCE(retry_count, 0) < $4
        AND (action_idempotency_key IS NULL OR
             (action_contract_id = $5 AND action_replay_until > clock_timestamp() + INTERVAL '30 seconds'))
      RETURNING retry_count, action_started_at, action_idempotency_key, action_replay_until, action_contract_id
    `, [claim.id, stepId, contractId ? randomUUID() : null, MAX_STEP_RETRIES, contractId || null]);
    return row;
  });
}

function recordStep(claim, stepId, status, { output = null, message = null } = {}) {
  return withClaim(claim, async client => {
    const value = output === null ? null : JSON.stringify(output);
    const result = await client.query(`
      UPDATE execution_steps
      SET status = $3, output = $4::jsonb, error_message = $5,
          finished_at = CASE WHEN $3 = 'pending' THEN NULL ELSE NOW() END
      WHERE execution_id = $1 AND checkpoint_key = $2 AND status IN ('pending', 'running')
        AND ($3 NOT IN ('success', 'pending') OR (status = 'running' AND action_started_at IS NOT NULL))
    `, [claim.id, stepId, status, value, message]);
    if (!result.rowCount) throw new Error('Invalid checkpoint outcome transition');
  });
}

function finishExecution(claim, expectedSteps, invalidSnapshot = false) {
  return withClaim(claim, async client => {
    let failureCode = invalidSnapshot ? 'invalid_workflow_snapshot' : null;
    if (!invalidSnapshot) {
      const { rows: [counts] } = await client.query(`
        SELECT count(*)::integer AS total,
               count(*) FILTER (WHERE status = 'success' OR
                 (status = 'skipped' AND output = '{"reason":"branch_not_selected"}'::jsonb))::integer AS succeeded,
               count(*) FILTER (WHERE status IN ('failed', 'uncertain') OR
                 (status = 'skipped' AND output IS DISTINCT FROM '{"reason":"branch_not_selected"}'::jsonb))::integer AS unsuccessful,
               bool_or(status = 'uncertain') AS uncertain
        FROM execution_steps WHERE execution_id = $1 AND checkpoint_key IS NOT NULL
      `, [claim.id]);
      if (counts.total !== expectedSteps || counts.succeeded + counts.unsuccessful !== counts.total) {
        throw new Error('Execution has unresolved checkpoints');
      }
      if (counts.uncertain) failureCode = 'external_outcome_uncertain';
      else if (counts.unsuccessful) failureCode = 'step_failed';
    }
    await client.query(`
      UPDATE executions
      SET status = $2, failure_code = $3, finished_at = NOW(),
          duration_ms = EXTRACT(EPOCH FROM (NOW() - started_at)) * 1000,
          claim_token = NULL, claim_expires_at = NULL
      WHERE id = $1
    `, [claim.id, failureCode ? 'failed' : 'success', failureCode]);
    if (failureCode) await recordFailure(client, claim, failureCode, claim.queueEvidence);
    return { success: failureCode === null, failureCode };
  });
}

module.exports = { claimExecution, inspectDelivery, recordAttemptFailure, renewClaim,
  loadCheckpoints, startAction, recordStep, finishExecution, LostClaimError };
