const pool = require('../../config/db');
const transaction = require('../../config/transaction');
const { HttpError } = require('../../utils/httpErrors');
const { workflowRevision } = require('./workflowRevision');

async function createWorkflow(
  userId,
  name,
  triggerType,
  config,
  cronExpression,
  nextRunAt
) {
  const result = await pool.query(
    `
    INSERT INTO workflows
    (
      user_id,
      name,
      trigger_type,
      config,
      cron_expression,
      next_run_at
    )
    VALUES ($1,$2,$3,$4,$5,$6)
    RETURNING *
    `,
    [
      userId,
      name,
      triggerType,
      config,
      cronExpression,
      nextRunAt
    ]
  );

  return result.rows[0];
}

async function getWorkflowsByUser(userId) {
  const result = await pool.query(
    `
    SELECT workflows.*, recent.latest_execution_at
    FROM workflows
    LEFT JOIN (
      SELECT workflow_id, max(started_at) AS latest_execution_at
      FROM executions WHERE user_id = $1 GROUP BY workflow_id
    ) recent ON recent.workflow_id = workflows.id
    WHERE workflows.user_id = $1
    ORDER BY workflows.created_at DESC
    `,
    [userId]
  );

  return result.rows;
}

async function getWorkflowById(id, userId) {
  const result = await pool.query(
    `
    SELECT * FROM workflows
    WHERE id = $1 AND user_id = $2
    `,
    [id, userId]
  );

  return result.rows[0];
}

async function updateWorkflow(id, userId, { name, triggerType, config, cronExpression, nextRunAt }, expected) {
  return transaction(async client => {
    const { rows: [current] } = await client.query(
      'SELECT * FROM workflows WHERE id = $1 AND user_id = $2 FOR UPDATE', [id, userId]);
    if (!current) throw new HttpError(404, 'Workflow not found');
    if (expected !== undefined && workflowRevision(current) !== expected) {
      throw new HttpError(412, 'Workflow changed since it was loaded. Keep a copy of your edits before reloading.');
    }
    const { rows: [workflow] } = await client.query(
    `UPDATE workflows SET name = $3, trigger_type = $4, config = $5, cron_expression = $6,
         next_run_at = CASE WHEN trigger_type = 'cron' AND $4 = 'cron' AND cron_expression = $6
           AND next_run_at IS NOT NULL AND $7::timestamp IS NOT NULL THEN next_run_at ELSE $7::timestamp END
     WHERE id = $1 AND user_id = $2 RETURNING *`,
      [id, userId, name, triggerType, config, cronExpression, nextRunAt]);
    return workflow;
  });
}

async function deleteWorkflow(id, userId) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN ISOLATION LEVEL READ COMMITTED');
    // Execution inserts take a key-share lock via the workflow foreign key.
    // Read their state in a new statement after acquiring the workflow lock.
    const owned = await client.query(
      'SELECT id FROM workflows WHERE id = $1 AND user_id = $2 FOR UPDATE',
      [id, userId]
    );
    if (!owned.rows.length) {
      await client.query('COMMIT');
      return {};
    }

    const unfinished = await client.query(
      "SELECT 1 FROM executions WHERE workflow_id = $1 AND status NOT IN ('success', 'failed') LIMIT 1",
      [id]
    );
    if (unfinished.rows.length) {
      await client.query('COMMIT');
      return { blocked: true };
    }

    const result = await client.query(
      'DELETE FROM workflows WHERE id = $1 AND user_id = $2 RETURNING *',
      [id, userId]
    );
    await client.query('COMMIT');
    return { workflow: result.rows[0] };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}
async function getDueCronWorkflows() {
  const result = await pool.query(
    `
    SELECT id, next_run_at::text AS occurrence
    FROM workflows
    WHERE trigger_type='cron'
    AND next_run_at <= NOW()
    `
  );

  return result.rows;
}
module.exports = {
  createWorkflow,
  getWorkflowsByUser,
  getWorkflowById,
  updateWorkflow,
  deleteWorkflow,
  getDueCronWorkflows
};
