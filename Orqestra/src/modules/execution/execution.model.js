const pool = require('../../config/db');

/**
 * Creates a new execution record.
 * FIX: Initial status is 'pending', not 'running'.
 * The service immediately sets it to 'queued' after creation.
 */
async function createExecution(workflowId, userId) {
  const result = await pool.query(
    `
    INSERT INTO executions
      (workflow_id, user_id, status)
    VALUES ($1, $2, 'pending')
    RETURNING *
    `,
    [workflowId, userId]
  );

  return result.rows[0];
}

// -------------------------------------------------------
// STEP LIFECYCLE METHODS
// -------------------------------------------------------

async function createExecutionStep(
  executionId,
  stepId,
  stepType,
  status = 'pending'
) {
  const result = await pool.query(
    `
    INSERT INTO execution_steps
      (execution_id, step_id, step_type, status)
    VALUES ($1, $2, $3, $4)
    RETURNING *
    `,
    [executionId, stepId, stepType, status]
  );

  return result.rows[0];
}

async function markStepRunning(executionId, stepId) {
  await pool.query(
    `
    UPDATE execution_steps
    SET
      status = 'running',
      started_at = NOW()
    WHERE execution_id = $1
      AND step_id = $2
    `,
    [executionId, stepId]
  );
}

async function markStepSuccess(executionId, stepId, output) {
  await pool.query(
    `
    UPDATE execution_steps
    SET
      status = 'success',
      output = $3,
      finished_at = NOW()
    WHERE execution_id = $1
      AND step_id = $2
    `,
    [executionId, stepId, output]
  );
}

async function markStepFailed(executionId, stepId, errorMessage) {
  await pool.query(
    `
    UPDATE execution_steps
    SET
      status = 'failed',
      error_message = $3,
      finished_at = NOW()
    WHERE execution_id = $1
      AND step_id = $2
    `,
    [executionId, stepId, errorMessage]
  );
}

async function markStepSkipped(executionId, stepId) {
  await pool.query(
    `
    UPDATE execution_steps
    SET status = 'skipped'
    WHERE execution_id = $1
      AND step_id = $2
    `,
    [executionId, stepId]
  );
}
async function incrementRetryCount(
  executionId,
  stepId
) {

  await pool.query(
    `
    UPDATE execution_steps
    SET retry_count = retry_count + 1
    WHERE execution_id = $1
    AND step_id = $2
    `,
    [
      executionId,
      stepId
    ]
  );

}


// -------------------------------------------------------
// EXECUTION LIFECYCLE METHODS
// -------------------------------------------------------


async function markExecutionComplete(id) {
  const result = await pool.query(
    `
    UPDATE executions
    SET
      status = 'success',
      finished_at = NOW(),
      duration_ms = EXTRACT(EPOCH FROM (NOW() - started_at)) * 1000
    WHERE id = $1
    RETURNING *
    `,
    [id]
  );

  return result.rows[0];
}

async function markExecutionFailed(id) {
  const result = await pool.query(
    `
    UPDATE executions
    SET
      status = 'failed',
      finished_at = NOW(),
      duration_ms = EXTRACT(EPOCH FROM (NOW() - started_at)) * 1000
    WHERE id = $1
    RETURNING *
    `,
    [id]
  );

  return result.rows[0];
}

async function markExecutionRunning(id, workflowId, userId) {
  const result = await pool.query(
    `
    UPDATE executions
    SET
      status = 'running',
      started_at = NOW()
    WHERE id = $1
      AND workflow_id = $2
      AND user_id = $3
      AND status IN ('pending', 'queued')
      AND execution_version IS NULL
    RETURNING *
    `,
    [id, workflowId, userId]
  );

  return result.rows[0];
}

async function getExecutionById(id, userId) {
  const result = await pool.query(
    `
    SELECT id, workflow_id, user_id, status, started_at, finished_at,
           duration_ms, moved_to_dlq, final_failure_reason, failure_code, attempts_started,
           scheduled_for, execution_version, workflow_snapshot, workflow_revision_number, trigger_source
    FROM executions
    WHERE id = $1
      AND user_id = $2
    `,
    [id, userId]
  );

  return result.rows[0];
}

async function getExecutionSteps(executionId) {
  const result = await pool.query(
    `
    SELECT id, execution_id, step_id, step_type, status, output, created_at,
           started_at, finished_at, error_message, retry_count, action_started_at
    FROM execution_steps
    WHERE execution_id = $1
    ORDER BY created_at ASC
    `,
    [executionId]
  );

  return result.rows;
}

async function markMovedToDLQ(
  executionId
) {

  await pool.query(
    `
    UPDATE executions
    SET moved_to_dlq = TRUE
    WHERE id = $1
    `,
    [executionId]
  );

}

module.exports = {
  createExecution,

  createExecutionStep,
  markStepRunning,
  markStepSuccess,
  markStepFailed,
  markStepSkipped,
   incrementRetryCount,

  markExecutionComplete,
  markExecutionFailed,
  markExecutionRunning,
  markMovedToDLQ,

  getExecutionById,
  getExecutionSteps,
};
