const pool = require('../../config/db');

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
    SELECT * FROM workflows
    WHERE user_id = $1
    ORDER BY created_at DESC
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
    SELECT *
    FROM workflows
    WHERE trigger_type='cron'
    AND next_run_at <= NOW()
    `
  );

  return result.rows;
}
async function updateNextRun(workflowId, nextRunAt) {
  await pool.query(
    `
    UPDATE workflows
    SET
      last_run_at = NOW(),
      next_run_at = $2
    WHERE id = $1
    `,
    [workflowId, nextRunAt]
  );
}
module.exports = {
  createWorkflow,
  getWorkflowsByUser,
  getWorkflowById,
  deleteWorkflow,
  getDueCronWorkflows,
  updateNextRun
};
