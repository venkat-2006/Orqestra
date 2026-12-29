const pool = require('../../config/db');

const historyQuery = {
  type: 'object',
  additionalProperties: false,
  properties: {
    before: { type: 'integer', minimum: 1, maximum: 2147483647 },
    workflow_id: { type: 'integer', minimum: 1, maximum: 2147483647 },
    limit: { type: 'integer', minimum: 1, maximum: 50, default: 25 }
  }
};

async function history(req) {
  const { before, workflow_id, limit } = req.query;
  const params = [req.user.id];
  let where = 'e.user_id = $1';
  if (before) where += ' AND e.id < $' + params.push(before);
  if (workflow_id) where += ' AND e.workflow_id = $' + params.push(workflow_id);
  const limitParam = params.push(limit + 1);
  const { rows } = await pool.query(
    'SELECT e.id, e.workflow_id, w.name AS workflow_name, e.status, e.started_at, e.finished_at, ' +
    'e.duration_ms, e.attempts_started, e.moved_to_dlq, e.failure_code FROM executions e ' +
    'JOIN workflows w ON w.id = e.workflow_id AND w.user_id = e.user_id ' +
    'WHERE ' + where + ' ORDER BY e.id DESC LIMIT $' + limitParam, params);
  const entries = rows.slice(0, limit);
  return { executions: entries, next_before: rows.length > limit ? entries.at(-1).id : null };
}

async function overview(req) {
  const { rows: [totals] } = await pool.query(
    "SELECT (SELECT count(*)::int FROM workflows WHERE user_id = $1) AS workflows, " +
    "count(*)::int AS executions, count(*) FILTER (WHERE status = 'success')::int AS succeeded, " +
    "count(*) FILTER (WHERE status = 'failed')::int AS failed, " +
    "count(*) FILTER (WHERE status NOT IN ('success','failed'))::int AS unfinished, " +
    "count(*) FILTER (WHERE moved_to_dlq)::int AS moved_to_dlq FROM executions WHERE user_id = $1",
    [req.user.id]);
  return totals;
}

module.exports = { historyQuery, history, overview };
