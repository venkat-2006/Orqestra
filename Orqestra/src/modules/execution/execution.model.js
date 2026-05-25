const pool = require('../../config/db');

async function createExecution(workflowId, userId) {
  const result = await pool.query(
    `
    INSERT INTO executions (workflow_id, user_id, status)
    VALUES ($1, $2, 'running')
    RETURNING *
    `,
    [workflowId, userId]
  );

  return result.rows[0];
}

async function createExecutionStep(executionId, step) {
  await pool.query(
    `
    INSERT INTO execution_steps
    (execution_id, step_id, step_type, status, output)
    VALUES ($1, $2, $3, $4, $5)
    `,
    [
      executionId,
      step.step_id,
      step.step_type,
      step.status,
      step.output
    ]
  );
}

async function markExecutionComplete(id) {
  await pool.query(
    `
    UPDATE executions
    SET status='success', finished_at=NOW()
    WHERE id=$1
    `,
    [id]
  );
}

async function markExecutionFailed(id) {
  await pool.query(
    `
    UPDATE executions
    SET status='failed', finished_at=NOW()
    WHERE id=$1
    `,
    [id]
  );
}
async function markExecutionQueued(id) {
  await pool.query(
    `
    UPDATE executions
    SET status='queued'
    WHERE id=$1
    `,
    [id]
  );
}
async function markExecutionRunning(id) {
  await pool.query(
    `
    UPDATE executions
    SET status='running'
    WHERE id=$1
    `,
    [id]
  );
}
async function getExecutionById(id, userId) {
  const result = await pool.query(
    `
    SELECT *
    FROM executions
    WHERE id = $1 AND user_id = $2
    `,
    [id, userId]
  );

  return result.rows[0];
}
module.exports = {
  createExecution,
  createExecutionStep,
  markExecutionComplete,
  markExecutionFailed,
  markExecutionQueued,
  markExecutionRunning,
  getExecutionById
};