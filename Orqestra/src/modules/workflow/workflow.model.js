const pool = require('../../config/db');
const transaction = require('../../config/transaction');
const { HttpError } = require('../../utils/httpErrors');
const { workflowRevision } = require('./workflowRevision');
const { validateDefinition } = require('./workflowDefinition');
const { readInteger } = require('../../config/env');

const latestRevision = `(SELECT max(number) FROM workflow_revisions WHERE workflow_id = workflows.id)`;
const workflowLimit = readInteger('WORKFLOW_OWNER_LIMIT', 100, 1, 10000);

async function recordRevision(client, workflow, number, source, restoredFrom = null) {
  const definition = {
    name: workflow.name, trigger_type: workflow.trigger_type, cron_expression: workflow.cron_expression,
    schedule_enabled: workflow.trigger_type === 'cron' ? Boolean(workflow.next_run_at) : null,
    config: workflow.config
  };
  await client.query(
    'INSERT INTO workflow_revisions (workflow_id, number, source, restored_from, definition) VALUES ($1,$2,$3,$4,$5)',
    [workflow.id, number, source, restoredFrom, definition]);
  return { ...workflow, revision_number: number };
}

async function createWorkflow(
  userId,
  name,
  triggerType,
  config,
  cronExpression,
  nextRunAt
) {
  return transaction(async client => {
    await client.query("SET LOCAL lock_timeout = '5s'");
    await client.query('SELECT pg_advisory_xact_lock(541199, $1)', [userId]);
    const { rowCount } = await client.query('SELECT 1 FROM workflows WHERE user_id=$1 OFFSET $2 LIMIT 1',
      [userId, workflowLimit - 1]);
    if (rowCount) throw new HttpError(409, 'Workflow limit reached');
    const result = await client.query(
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

    return recordRevision(client, result.rows[0], 1, 'created');
  });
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
    SELECT workflows.*, ${latestRevision} AS revision_number FROM workflows
    WHERE id = $1 AND user_id = $2
    `,
    [id, userId]
  );

  return result.rows[0];
}

async function updateWorkflow(id, userId, definition, expected, restoredFrom) {
  return transaction(async client => {
    const { rows: [current] } = await client.query(
      'SELECT * FROM workflows WHERE id = $1 AND user_id = $2 FOR UPDATE', [id, userId]);
    if (!current) throw new HttpError(404, 'Workflow not found');
    // Read the head after acquiring the row lock, so a waiter sees the committed revision.
    const { rows: [{ number }] } = await client.query(
      'SELECT max(number) AS number FROM workflow_revisions WHERE workflow_id = $1', [id]);
    current.revision_number = number;
    if (expected !== undefined && workflowRevision(current) !== expected) {
      throw new HttpError(412, 'Workflow changed since it was loaded. Keep a copy of your edits before reloading.');
    }
    if (restoredFrom !== undefined) {
      const { rows: [revision] } = await client.query(
        'SELECT definition FROM workflow_revisions WHERE workflow_id = $1 AND number = $2', [id, restoredFrom]);
      if (!revision) throw new HttpError(404, 'Workflow revision not found');
      const { schedule_enabled: _enabled, ...recorded } = revision.definition;
      definition = validateDefinition({
        ...recorded, ...(recorded.trigger_type === 'cron' && { schedule_enabled: false })
      });
    }
    const { name, triggerType, config, cronExpression, nextRunAt } = definition;
    const { rows: [workflow] } = await client.query(
    `UPDATE workflows SET name = $3, trigger_type = $4, config = $5, cron_expression = $6,
         next_run_at = CASE WHEN trigger_type = 'cron' AND $4 = 'cron' AND cron_expression = $6
           AND next_run_at IS NOT NULL AND $7::timestamp IS NOT NULL THEN next_run_at ELSE $7::timestamp END
     WHERE id = $1 AND user_id = $2 RETURNING *`,
      [id, userId, name, triggerType, config, cronExpression, nextRunAt]);
    workflow.revision_number = number;
    if (restoredFrom === undefined && workflowRevision(workflow) === workflowRevision(current)) return workflow;
    return recordRevision(client, workflow, (number ?? 0) + 1,
      restoredFrom === undefined ? 'edited' : 'restored', restoredFrom);
  });
}

async function listRevisions(id, userId, before, limit) {
  const { rows } = await pool.query(
    `SELECT r.number, r.recorded_at, r.source, r.restored_from
       FROM workflows w LEFT JOIN LATERAL (
         SELECT number, recorded_at, source, restored_from FROM workflow_revisions
         WHERE workflow_id = w.id AND ($3::integer IS NULL OR number < $3)
         ORDER BY number DESC LIMIT $4
       ) r ON true WHERE w.id = $1 AND w.user_id = $2
       ORDER BY r.number DESC`, [id, userId, before, limit]);
  if (!rows.length) throw new HttpError(404, 'Workflow not found');
  return rows.filter(row => row.number !== null);
}

async function getRevision(id, userId, number) {
  const { rows: [revision] } = await pool.query(
    `SELECT r.number, r.recorded_at, r.source, r.restored_from, r.definition
       FROM workflow_revisions r JOIN workflows w ON w.id = r.workflow_id
       WHERE w.id = $1 AND w.user_id = $2 AND r.number = $3`, [id, userId, number]);
  if (!revision) throw new HttpError(404, 'Workflow revision not found');
  return revision;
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
  listRevisions,
  getRevision,
  deleteWorkflow,
  getDueCronWorkflows
};
