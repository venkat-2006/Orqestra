const { CronExpressionParser } = require('cron-parser');
const transaction = require('../../config/transaction');

async function insertIntent(client, workflow, occurrence = null) {
  const { rows: [execution] } = await client.query(
    `INSERT INTO executions (workflow_id, user_id, status, execution_version, workflow_snapshot, scheduled_for, started_at)
     VALUES ($1, $2, 'pending', 1, $3, $4, NULL)
     RETURNING id`,
    [workflow.id, workflow.user_id, workflow.config, occurrence]
  );
  await client.query('UPDATE executions SET queue_job_id = $2 WHERE id = $1',
    [execution.id, 'execution-' + execution.id]);
  await client.query("INSERT INTO execution_outbox (execution_id, kind) VALUES ($1, 'execution.enqueue')",
    [execution.id]);
  return execution.id;
}

function acceptManual(workflowId, userId) {
  return transaction(async client => {
    const { rows: [workflow] } = await client.query(
      'SELECT id, user_id, config FROM workflows WHERE id = $1 AND user_id = $2 FOR KEY SHARE',
      [workflowId, userId]
    );
    return workflow ? insertIntent(client, workflow) : null;
  });
}

function acceptOccurrence(workflowId, occurrence) {
  return transaction(async client => {
    const { rows: [workflow] } = await client.query(
      `SELECT id, user_id, config, cron_expression, clock_timestamp() AS claimed_at
       FROM workflows
       WHERE id = $1 AND trigger_type = 'cron' AND next_run_at = $2::timestamp AND next_run_at <= NOW()
       FOR UPDATE SKIP LOCKED`,
      [workflowId, occurrence]
    );
    if (!workflow) return null;

    const nextRun = CronExpressionParser.parse(workflow.cron_expression, {
      currentDate: workflow.claimed_at
    }).next().toDate();
    const id = await insertIntent(client, workflow, occurrence);
    await client.query('UPDATE workflows SET last_run_at = NOW(), next_run_at = $2 WHERE id = $1',
      [workflowId, nextRun]);
    return id;
  });
}

module.exports = { acceptManual, acceptOccurrence };
