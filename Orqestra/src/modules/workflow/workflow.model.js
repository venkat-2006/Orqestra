const pool = require('../../config/db');

async function createWorkflow(userId, name, triggerType, config) {
  const result = await pool.query(
    `
    INSERT INTO workflows (user_id, name, trigger_type, config)
    VALUES ($1, $2, $3, $4)
    RETURNING *
    `,
    [userId, name, triggerType, config]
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
  const result = await pool.query(
    `
    DELETE FROM workflows
    WHERE id = $1 AND user_id = $2
    RETURNING *
    `,
    [id, userId]
  );

  return result.rows[0];
}

module.exports = {
  createWorkflow,
  getWorkflowsByUser,
  getWorkflowById,
  deleteWorkflow
};