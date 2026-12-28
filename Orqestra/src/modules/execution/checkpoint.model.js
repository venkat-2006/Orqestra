const { randomUUID } = require('node:crypto');
const pool = require('../../config/db');
const transaction = require('../../config/transaction');
const { MAX_STEP_RETRIES } = require('../../reliability/retryManager');

class LostClaimError extends Error {
  constructor() {
    super('Execution claim is no longer valid');
  }
}

async function claimExecution({ executionId, workflowId, userId }, jobId) {
  const { rows: [row] } = await pool.query(`
    UPDATE executions
    SET status = 'running', started_at = COALESCE(started_at, NOW()),
        claim_token = $5, claim_expires_at = clock_timestamp() + INTERVAL '30 seconds'
    WHERE id = $1 AND workflow_id = $2 AND user_id = $3 AND queue_job_id = $4
      AND execution_version = 1
      AND (status IN ('pending', 'queued')
        OR (status = 'running' AND claim_expires_at <= clock_timestamp()))
    RETURNING id, claim_token, workflow_snapshot
  `, [executionId, workflowId, userId, jobId, randomUUID()]);
  return row;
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
      SELECT checkpoint_key, status, retry_count, action_started_at,
             action_idempotency_key, action_replay_until
      FROM execution_steps WHERE execution_id = $1 AND checkpoint_key IS NOT NULL
    `, [claim.id]);
    return new Map(rows.map(row => [row.checkpoint_key, row]));
  });
}

function startAction(claim, stepId, idempotent) {
  return withClaim(claim, async client => {
    const { rows: [row] } = await client.query(`
      UPDATE execution_steps
      SET status = 'running',
          retry_count = COALESCE(retry_count, 0) + CASE WHEN action_started_at IS NULL THEN 0 ELSE 1 END,
          started_at = COALESCE(started_at, NOW()),
          action_started_at = clock_timestamp(),
          action_idempotency_key = CASE WHEN action_started_at IS NULL THEN $3 ELSE action_idempotency_key END,
          action_replay_until = CASE WHEN action_started_at IS NULL AND $3::uuid IS NOT NULL
            THEN clock_timestamp() + INTERVAL '24 hours' ELSE action_replay_until END
      WHERE execution_id = $1 AND checkpoint_key = $2 AND status IN ('pending', 'running')
        AND COALESCE(retry_count, 0) < $4
        AND (action_idempotency_key IS NULL OR action_replay_until > clock_timestamp() + INTERVAL '30 seconds')
      RETURNING retry_count, action_started_at, action_idempotency_key, action_replay_until
    `, [claim.id, stepId, idempotent ? randomUUID() : null, MAX_STEP_RETRIES]);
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
               count(*) FILTER (WHERE status = 'success')::integer AS succeeded,
               count(*) FILTER (WHERE status IN ('failed', 'skipped', 'uncertain'))::integer AS unsuccessful,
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
    return { success: failureCode === null, failureCode };
  });
}

module.exports = { claimExecution, renewClaim, loadCheckpoints, startAction, recordStep, finishExecution, LostClaimError };
