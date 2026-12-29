const pool = require('../config/db');
const transaction = require('../config/transaction');
const { redisPrefix } = require('../queue/redisConfig');
const { executionQueueName } = require('../queue/executionQueue');
const { deadLetterQueueName, noticeJobId, matchesNotice } = require('../deadletter/deadLetterQueue');
const { failureDetails } = require('../deadletter/eligibility');
const { readExecutionEvidence } = require('../deadletter/reconciler');
const { readHeartbeats } = require('./heartbeat');

const query = (text, values) => transaction(async client => {
  await client.query("SET LOCAL statement_timeout = '2s'");
  return client.query({ text, values, query_timeout: 2500 });
}, { readOnly: true });
const recent = "finished_at >= NOW() - INTERVAL '1 hour'";

async function readiness(redis) {
  const [postgres, broker] = await Promise.allSettled([pool.query({ text: 'SELECT 1', query_timeout: 1500 }), redis.ping()]);
  return { postgres: postgres.status === 'fulfilled', redis: broker.status === 'fulfilled' && broker.value === 'PONG' };
}

async function databaseSummary() {
  return (await query(`SELECT
    (SELECT json_build_object(
      'success_last_hour', count(*) FILTER (WHERE status='success' AND ${recent}),
      'failed_last_hour', count(*) FILTER (WHERE status='failed' AND ${recent}),
      'mean_duration_ms_last_hour', avg(duration_ms) FILTER (WHERE status IN ('success','failed') AND ${recent}),
      'p95_duration_ms_last_hour', percentile_cont(0.95) WITHIN GROUP (ORDER BY duration_ms)
        FILTER (WHERE status IN ('success','failed') AND ${recent}),
      'retried_last_hour', count(*) FILTER (WHERE attempts_started>1 AND ${recent}),
      'managed_unresolved', count(*) FILTER (WHERE execution_version=1 AND status IN ('pending','queued','running')),
      'managed_running_without_lease', count(*) FILTER (WHERE execution_version=1 AND status='running'
        AND (claim_expires_at IS NULL OR claim_expires_at <= NOW())),
      'unmanaged_unresolved', count(*) FILTER (WHERE execution_version IS NULL AND status IN ('pending','queued','running'))
    ) FROM executions) AS executions,
    (SELECT json_build_object('pending', count(*) FILTER (WHERE published_at IS NULL AND cancelled_at IS NULL),
      'pending_retried', count(*) FILTER (WHERE published_at IS NULL AND cancelled_at IS NULL AND attempt_count>1),
      'expired_leases', count(*) FILTER (WHERE published_at IS NULL AND cancelled_at IS NULL AND lease_expires_at<=NOW()),
      'oldest_pending_seconds', COALESCE(EXTRACT(epoch FROM NOW()-min(created_at)
        FILTER (WHERE published_at IS NULL AND cancelled_at IS NULL)),0)) FROM execution_outbox) AS outbox,
    (SELECT json_build_object('total',count(*), 'unreceived',count(*) FILTER (WHERE received_at IS NULL),
      'review_required',count(*) FILTER (WHERE requires_review),
      'uncertain_external_actions',count(*) FILTER (WHERE unresolved_external_action)) FROM execution_failures) AS failures,
    (SELECT COALESCE(json_object_agg(category,n),'{}') FROM (SELECT
      CASE WHEN failure_category IN ('infrastructure','stalled','external','internal','invalid','delivery','conflict')
           THEN failure_category ELSE 'unknown' END AS category,count(*) AS n FROM execution_failures GROUP BY 1) grouped) AS failure_categories,
    (SELECT json_object_agg(relname,pg_total_relation_size(c.oid)) FROM pg_class c
      WHERE relnamespace='public'::regnamespace AND relname IN ('executions','execution_steps',
      'execution_outbox','execution_failures','api_idempotency')) AS retained_bytes`)).rows[0];
}

async function queueSummary(redis) {
  const names = [executionQueueName, deadLetterQueueName];
  const listStates = ['wait', 'active', 'paused'];
  const sortedStates = ['delayed', 'prioritized', 'waiting-children', 'failed', 'completed'];
  const pipeline = redis.pipeline();
  for (const name of names) {
    const key = `${redisPrefix()}:${name}:`;
    for (const state of listStates) pipeline.llen(key + state);
    for (const state of sortedStates) pipeline.zcard(key + state);
    pipeline.scard(key + 'stalled');
  }
  const replies = await pipeline.exec();
  if (replies.some(([error]) => error)) throw new Error('Queue diagnostics unavailable');
  return Object.fromEntries(names.map((name, index) => [name, Object.fromEntries(
    [...listStates, ...sortedStates, 'stalled_candidates'].map((state, offset, states) =>
      [state, replies[index * states.length + offset][1]])
  )]));
}

async function snapshot(redis) {
  const [pg, queues, services] = await Promise.allSettled([databaseSummary(), queueSummary(redis), readHeartbeats(redis)]);
  return { postgres: pg.status === 'fulfilled' ? pg.value : null,
    queues: queues.status === 'fulfilled' ? queues.value : null,
    heartbeats: services.status === 'fulfilled' ? services.value : null };
}

async function unresolved(after) {
  return (await query(`SELECT id,status,attempts_started,finished_at FROM executions
    WHERE execution_version=1 AND id>$1 AND (status IN ('pending','queued','running','failed') OR EXISTS
      (SELECT 1 FROM execution_failures f WHERE f.execution_id=executions.id AND f.requires_review))
    ORDER BY id LIMIT 25`, [after])).rows;
}

async function inspectExecution(session, id) {
  const { rows: [execution] } = await query(`SELECT id,workflow_id,user_id,queue_job_id,status,failure_code,
    attempts_started,started_at,finished_at,duration_ms,COALESCE(claim_expires_at>NOW(),false) AS lease_active
    FROM executions WHERE id=$1 AND execution_version=1`, [id]);
  if (!execution) return null;
  const [checkpoints, outbox, failures, queue] = await Promise.all([
    query(`SELECT id,CASE WHEN step_type IN ('http','log') THEN step_type ELSE 'other' END AS step_type,
      status,retry_count,action_started_at IS NOT NULL AS action_started FROM execution_steps
      WHERE execution_id=$1 AND checkpoint_key IS NOT NULL ORDER BY id LIMIT 101`, [id]),
    query(`SELECT kind,attempt_count,created_at,available_at,published_at,cancelled_at,lease_expires_at
      FROM execution_outbox WHERE execution_id=$1 ORDER BY id`, [id]),
    query(`SELECT failure_code,queue_state,requires_review,unresolved_external_action,created_at,received_at
      FROM execution_failures WHERE execution_id=$1`, [id]),
    Promise.all([readExecutionEvidence(session, execution), session.queue(deadLetterQueueName).then(async broker => {
      const job = await broker.getJob(noticeJobId(id));
      return !job ? 'missing' : matchesNotice(job, id) ? job.getState() : 'corrupt';
    })]).then(([workflow, notice]) => ({ workflow, notice }), () => null)
  ]);
  const uncertain = checkpoints.rows.some(step => step.step_type === 'http' && step.action_started &&
    ['pending', 'running', 'uncertain'].includes(step.status)) || Boolean(failures.rows[0]?.unresolved_external_action);
  const queueState = queue?.workflow.state;
  const ambiguous = !queue || ['corrupt', 'unknown'].includes(queueState) ||
    (queueState === 'missing' && execution.attempts_started > 0) ||
    (queueState === 'completed' && !['success', 'failed'].includes(execution.status));
  const { user_id, workflow_id, queue_job_id, failure_code, ...state } = execution;
  const failure = failures.rows[0];
  if (failure) {
    const classification = failureDetails(failure.failure_code);
    failure.category = classification?.category ?? 'unknown';
    if (!classification) failure.failure_code = 'unknown';
  }
  return { execution: { ...state, failure_code: failureDetails(failure_code) || failure_code === 'step_failed' ? failure_code : null },
    checkpoints: checkpoints.rows.slice(0, 100), checkpoints_truncated: checkpoints.rows.length > 100,
    outbox: outbox.rows, failure: failure ?? null, queue,
    requires_operator_review: uncertain || ambiguous || checkpoints.rows.length > 100 || Boolean(failure?.requires_review) };
}

module.exports = { readiness, snapshot, unresolved, inspectExecution };
