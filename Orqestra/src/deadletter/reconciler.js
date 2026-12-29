const pool = require('../config/db');
const transaction = require('../config/transaction');
const { executionQueueName, matchesExecution } = require('../queue/executionQueue');
const { deadLetterQueueName, noticeJobId } = require('./deadLetterQueue');
const { failureDetails, queueFailureCode } = require('./eligibility');
const { recordFailure } = require('./failure.model');
const { decide } = require('./reconcilePolicy');

const BATCH_SIZE = 25;
const actionableStates = ['failed', 'corrupt', 'completed', 'missing', 'unknown'];
const contentionCodes = new Set(['55P03', '40001', '40P01']);

async function readExecutionEvidence(session, row) {
  if (row.queue_job_id !== 'execution-' + row.id) return { state: 'corrupt' };
  const queue = await session.queue(executionQueueName);
  const job = await queue.getJob(row.queue_job_id);
  if (!job) return { state: 'missing' };
  if (!matchesExecution(job, { ...row, execution_id: row.id })) return { state: 'corrupt' };
  const state = await job.getState();
  return {
    state,
    code: state === 'failed' ? queueFailureCode(job.failedReason) : null,
    attemptsMade: job.attemptsMade,
    attemptsStarted: job.attemptsStarted,
    finishedAt: Number.isFinite(job.finishedOn) && job.finishedOn > 0 && job.finishedOn < 8640000000000000
      ? new Date(job.finishedOn) : null
  };
}

const operatorCodes = new Set(['terminal_stall', 'infrastructure_retry_exhausted', 'processor_budget_exhausted']);

async function applyEvidence(candidate, evidence, operator = false) {
  return transaction(async client => {
    await client.query("SET LOCAL lock_timeout = '2s'");
    const { rows: [row] } = await client.query(`
      SELECT id, workflow_id, user_id, queue_job_id, status, failure_code, attempts_started,
             EXISTS (SELECT FROM execution_steps s
                     WHERE s.execution_id = executions.id AND s.checkpoint_key IS NOT NULL) AS has_checkpoints,
             xmin::text AS revision, COALESCE(claim_expires_at > clock_timestamp(), false) AS lease_active
      FROM executions WHERE id = $1 AND execution_version = 1 FOR UPDATE
    `, [candidate.id]);
    if (!row || row.revision !== candidate.revision || row.lease_active) return false;
    if (operator) {
      if (!['pending', 'queued', 'running'].includes(row.status)) return false;
      const { rowCount } = await client.query(`SELECT 1 FROM execution_steps WHERE execution_id = $1
        AND step_type = 'http' AND action_started_at IS NOT NULL
        AND status IN ('pending', 'running', 'uncertain') LIMIT 1`, [row.id]);
      if (rowCount) return false;
    }

    const { rows: [dispatch] } = await client.query(`
      SELECT published_at, cancelled_at, lease_expires_at > clock_timestamp() AS dispatch_active,
             COALESCE(published_at, created_at) < clock_timestamp() - INTERVAL '30 seconds' AS dispatch_old
      FROM execution_outbox WHERE execution_id = $1 AND kind = 'execution.enqueue'
      FOR UPDATE
    `, [row.id]);
    const decision = decide({ ...row, ...dispatch, dispatch_exists: Boolean(dispatch) }, evidence);
    if (operator && (dispatch?.dispatch_active || !decision?.finalize || !operatorCodes.has(decision.code))) return false;
    const retireDispatch = ['success', 'failed'].includes(row.status) &&
      ['missing', 'unknown'].includes(evidence?.state) && dispatch && !dispatch.published_at &&
      !dispatch.cancelled_at && !dispatch.dispatch_active;
    if (!decision && !retireDispatch) return false;

    if (decision?.finalize) {
      await client.query(`
        UPDATE executions SET status = 'failed', finished_at = NOW(), failure_code = $2,
          duration_ms = EXTRACT(EPOCH FROM (NOW() - started_at)) * 1000,
          claim_token = NULL, claim_expires_at = NULL
        WHERE id = $1
      `, [row.id, decision.code]);
    }
    await client.query(`
      UPDATE execution_outbox SET cancelled_at = NOW(), lease_token = NULL, lease_expires_at = NULL
      WHERE execution_id = $1 AND kind = 'execution.enqueue' AND published_at IS NULL AND cancelled_at IS NULL
    `, [row.id]);
    if (decision) await recordFailure(client, row, decision.code, evidence || {});
    return true;
  });
}

async function reconcileExecutions(session, after = 0) {
  const { rows } = await pool.query(`
    SELECT id, workflow_id, user_id, queue_job_id, failure_code, status,
           xmin::text AS revision, COALESCE(claim_expires_at > clock_timestamp(), false) AS lease_active
    FROM executions WHERE execution_version = 1 AND id > $1 ORDER BY id LIMIT $2
  `, [after, BATCH_SIZE]);
  let redisUnavailable = false;
  let deferredLocks = 0;
  for (const row of rows) {
    if (row.lease_active) continue;
    let evidence;
    if (!redisUnavailable) {
      try {
        evidence = await readExecutionEvidence(session, row);
        if (actionableStates.includes(evidence.state) && row.status !== 'failed') {
          const confirmed = await readExecutionEvidence(session, row);
          if (confirmed.state !== evidence.state || confirmed.code !== evidence.code ||
              confirmed.attemptsStarted !== evidence.attemptsStarted ||
              confirmed.attemptsMade !== evidence.attemptsMade) continue;
          evidence = confirmed;
        }
      } catch {
        redisUnavailable = true;
        evidence = undefined;
      }
    }
    const missing = ['missing', 'unknown'].includes(evidence?.state);
    if (row.status === 'success' && evidence?.state !== 'failed' && !missing) continue;
    if (row.status === 'failed' && !failureDetails(row.failure_code) && !missing) continue;
    if (!['success', 'failed'].includes(row.status) &&
        !actionableStates.includes(evidence?.state)) continue;
    try {
      await applyEvidence(row, evidence);
    } catch (error) {
      if (!contentionCodes.has(error.code)) throw error;
      deferredLocks++;
    }
  }
  return { cursor: rows.length === BATCH_SIZE ? rows.at(-1).id : 0, redisUnavailable, deferredLocks };
}

async function reconcileNotices(session, after = 0) {
  const { rows } = await pool.query(`
    SELECT f.execution_id, o.published_at::text AS published_at
    FROM execution_failures f
    JOIN execution_outbox o ON o.execution_id = f.execution_id AND o.kind = 'dlq.publish'
    WHERE f.execution_id > $1 AND f.received_at IS NULL
      AND o.published_at < NOW() - INTERVAL '30 seconds'
    ORDER BY f.execution_id LIMIT $2
  `, [after, BATCH_SIZE]);
  if (!rows.length) return 0;
  const queue = await session.queue(deadLetterQueueName);
  for (const row of rows) {
    if (await queue.getJob(noticeJobId(row.execution_id))) continue;
    // Lock receipt before reopening the notice. Completion from the consumer is authoritative.
    try {
      await transaction(async client => {
        await client.query("SET LOCAL lock_timeout = '2s'");
        const receipt = await client.query(
          'SELECT 1 FROM execution_failures WHERE execution_id = $1 AND received_at IS NULL FOR UPDATE',
          [row.execution_id]
        );
        if (!receipt.rowCount) return;
        await client.query(`
          UPDATE execution_outbox
          SET published_at = NULL, available_at = NOW()
          WHERE execution_id = $1 AND kind = 'dlq.publish' AND published_at = $2
        `, [row.execution_id, row.published_at]);
      });
    } catch (error) {
      if (!contentionCodes.has(error.code)) throw error;
    }
  }
  return rows.length === BATCH_SIZE ? rows.at(-1).execution_id : 0;
}

async function reconcileConfirmedFailure(session, id) {
  const { rows: [row] } = await pool.query({ text: `SELECT id, workflow_id, user_id, queue_job_id, status,
    xmin::text AS revision, COALESCE(claim_expires_at > clock_timestamp(), false) AS lease_active,
    EXISTS (SELECT FROM execution_steps s WHERE s.execution_id=executions.id AND s.step_type='http'
      AND s.action_started_at IS NOT NULL AND s.status IN ('pending','running','uncertain')) AS uncertain_http
    FROM executions WHERE id = $1 AND execution_version = 1`, values: [id], query_timeout: 2500 });
  if (!row) return 'not_found';
  if (row.lease_active || !['pending', 'queued', 'running'].includes(row.status)) return 'unchanged';
  if (row.uncertain_http) return 'review_required';
  const observed = await readExecutionEvidence(session, row);
  if (observed.state !== 'failed' || !operatorCodes.has(observed.code)) return 'review_required';
  const confirmed = await readExecutionEvidence(session, row);
  if (confirmed.state !== observed.state || confirmed.code !== observed.code ||
      confirmed.attemptsMade !== observed.attemptsMade || confirmed.attemptsStarted !== observed.attemptsStarted ||
      confirmed.finishedAt?.getTime() !== observed.finishedAt?.getTime()) return 'review_required';
  try {
    return await applyEvidence(row, confirmed, true) ? 'reconciled' : 'unchanged';
  } catch (error) {
    if (contentionCodes.has(error.code)) return 'retry_later';
    throw error;
  }
}

module.exports = { reconcileExecutions, reconcileNotices, reconcileConfirmedFailure, readExecutionEvidence };
