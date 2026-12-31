const transaction = require('../../config/transaction');

function query(text, values) {
  return transaction(async db => {
    await db.query("SET LOCAL statement_timeout = '2500ms'");
    return db.query({ text, values, query_timeout: 3000 });
  }, { readOnly: true });
}

const historyQuery = {
  type: 'object',
  additionalProperties: false,
  properties: {
    before: { type: 'integer', minimum: 1, maximum: 2147483647 },
    workflow_id: { type: 'integer', minimum: 1, maximum: 2147483647 },
    status: { enum: ['pending', 'queued', 'running', 'success', 'failed'] },
    q: { type: 'string', minLength: 1, maxLength: 80 },
    from: { type: 'string', format: 'date' },
    to: { type: 'string', format: 'date' },
    limit: { type: 'integer', minimum: 1, maximum: 50, default: 25 }
  }
};

async function history(req) {
  const { before, workflow_id, limit, status, q, from, to } = req.query;
  const params = [req.user.id];
  let where = 'e.user_id = $1';
  if (before) where += ' AND e.id < $' + params.push(before);
  if (workflow_id) where += ' AND e.workflow_id = $' + params.push(workflow_id);
  if (status) where += ' AND e.status = $' + params.push(status);
  if (q) {
    const index = params.push(q);
    where += ' AND (strpos(lower(w.name), lower($' + index + ')) > 0 OR e.id::text = $' + index + ')';
  }
  if (from) where += ' AND e.started_at >= $' + params.push(from) + '::date';
  if (to) where += ' AND e.started_at < ($' + params.push(to) + '::date + 1)';
  const limitParam = params.push(limit + 1);
  const { rows } = await query(
    'SELECT e.id, e.workflow_id, w.name AS workflow_name, e.status, e.started_at, e.finished_at, ' +
    'e.duration_ms, e.attempts_started, e.moved_to_dlq, e.failure_code, ' +
    "COALESCE(e.trigger_source, CASE WHEN e.scheduled_for IS NOT NULL THEN 'cron' WHEN e.execution_version IS NOT NULL THEN 'manual' END) AS trigger_type FROM executions e " +
    'JOIN workflows w ON w.id = e.workflow_id AND w.user_id = e.user_id ' +
    'WHERE ' + where + ' ORDER BY e.id DESC LIMIT $' + limitParam, params);
  const entries = rows.slice(0, limit);
  return { executions: entries, next_before: rows.length > limit ? entries.at(-1).id : null };
}

async function overview(req) {
  const { rows: [totals] } = await query(
    "SELECT (SELECT count(*)::int FROM workflows WHERE user_id = $1) AS workflows, " +
    "count(*)::int AS executions, count(*) FILTER (WHERE status = 'success')::int AS succeeded, " +
    "count(*) FILTER (WHERE status = 'failed')::int AS failed, " +
    "count(*) FILTER (WHERE status = 'running')::int AS running, " +
    "count(*) FILTER (WHERE status IN ('pending','queued'))::int AS queued, " +
    "count(*) FILTER (WHERE status NOT IN ('success','failed'))::int AS unfinished, " +
    "count(*) FILTER (WHERE moved_to_dlq)::int AS moved_to_dlq, " +
    "(SELECT COALESCE(json_agg(daily ORDER BY day), '[]') FROM (" +
      "SELECT started_at::date AS day, count(*)::int AS total, " +
      "count(*) FILTER (WHERE status = 'success')::int AS succeeded, " +
      "count(*) FILTER (WHERE status = 'failed')::int AS failed, " +
      "count(*) FILTER (WHERE attempts_started > 1)::int AS retried, " +
      "round(avg(duration_ms))::float8 AS mean_duration_ms " +
    "FROM executions WHERE user_id = $1 AND started_at >= current_date - 6 AND started_at < current_date + 1 " +
    "GROUP BY started_at::date) daily) AS daily, current_date::text AS as_of_day FROM executions WHERE user_id = $1",
    [req.user.id]);
  return totals;
}

module.exports = { historyQuery, history, overview };
