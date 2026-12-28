const pool = require('../config/db');
const { failureDetails } = require('./eligibility');

function safeCounter(value) {
  return Number.isInteger(value) && value >= 0 && value <= 2147483647 ? value : null;
}

async function recordFailure(client, execution, code, evidence = {}) {
  const details = failureDetails(code);
  if (!details) return;
  await client.query(`
    INSERT INTO execution_failures (execution_id, workflow_id, user_id, queue_job_id, failure_code,
      failure_category, summary, attempts_started, requires_review, queue_state,
      queue_attempts_made, queue_attempts_started, queue_finished_at, unresolved_external_action)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,true,$9,$10,$11,$12,
      EXISTS (SELECT FROM execution_steps WHERE execution_id = $1 AND checkpoint_key IS NOT NULL
        AND step_type = 'http' AND action_started_at IS NOT NULL AND status IN ('pending','running','uncertain')))
    ON CONFLICT (execution_id) DO UPDATE SET
      queue_state = CASE WHEN execution_failures.queue_state IN ('failed','completed','corrupt')
        THEN execution_failures.queue_state ELSE COALESCE(EXCLUDED.queue_state, execution_failures.queue_state) END,
      queue_attempts_made = GREATEST(EXCLUDED.queue_attempts_made, execution_failures.queue_attempts_made),
      queue_attempts_started = GREATEST(EXCLUDED.queue_attempts_started, execution_failures.queue_attempts_started),
      queue_finished_at = GREATEST(EXCLUDED.queue_finished_at, execution_failures.queue_finished_at),
      unresolved_external_action = execution_failures.unresolved_external_action OR EXCLUDED.unresolved_external_action
    WHERE (EXCLUDED.queue_state IS NOT NULL AND
           COALESCE(execution_failures.queue_state, '') NOT IN ('failed','completed','corrupt') AND
           execution_failures.queue_state IS DISTINCT FROM EXCLUDED.queue_state)
       OR GREATEST(EXCLUDED.queue_attempts_made, execution_failures.queue_attempts_made)
          IS DISTINCT FROM execution_failures.queue_attempts_made
       OR GREATEST(EXCLUDED.queue_attempts_started, execution_failures.queue_attempts_started)
          IS DISTINCT FROM execution_failures.queue_attempts_started
       OR GREATEST(EXCLUDED.queue_finished_at, execution_failures.queue_finished_at)
          IS DISTINCT FROM execution_failures.queue_finished_at
       OR (EXCLUDED.unresolved_external_action AND NOT execution_failures.unresolved_external_action)
  `, [execution.id, execution.workflow_id, execution.user_id, 'execution-' + execution.id, code,
    details.category, details.summary, execution.attempts_started ?? 0, evidence.state ?? null,
    safeCounter(evidence.attemptsMade), safeCounter(evidence.attemptsStarted), evidence.finishedAt ?? null]);
  await client.query(`
    INSERT INTO execution_outbox (execution_id, kind) VALUES ($1, 'dlq.publish')
    ON CONFLICT (execution_id, kind) DO NOTHING
  `, [execution.id]);
}

async function receiveFailure(executionId) {
  const result = await pool.query(`
    UPDATE execution_failures SET received_at = NOW()
    WHERE execution_id = $1 AND received_at IS NULL
  `, [executionId]);
  if (result.rowCount) return 'received';
  const existing = await pool.query('SELECT 1 FROM execution_failures WHERE execution_id = $1', [executionId]);
  return existing.rowCount ? 'duplicate' : 'missing';
}

module.exports = { recordFailure, receiveFailure };
