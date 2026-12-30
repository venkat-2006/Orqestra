const pool = require('../../config/db');
const logger = require('../../observability/logger');
const { readInteger } = require('../../config/env');

const outcomes = ['accepted', 'duplicate', 'stale_signature', 'invalid_signature', 'invalid_payload',
  'delivery_conflict', 'revoked', 'throttled', 'daily_quota', 'unavailable'];
const retention = () => readInteger('WEBHOOK_DIAGNOSTIC_DAYS', 14, 1, 90);

async function record(id, result, executionId = null) {
  try {
    await pool.query(`WITH event AS (SELECT nextval('public.webhook_diagnostic_index') AS id)
      INSERT INTO public.webhook_diagnostics (webhook_id, slot, event_id, result, execution_id)
      SELECT $1, (id % 128)::integer, id, $2, $3 FROM event
      ON CONFLICT (webhook_id, slot) DO UPDATE SET event_id=EXCLUDED.event_id, result=EXCLUDED.result,
        execution_id=EXCLUDED.execution_id, recorded_at=EXCLUDED.recorded_at
      WHERE webhook_diagnostics.event_id < EXCLUDED.event_id`, [id, result, executionId]);
  } catch {
    // Recording is best-effort. Database evidence of acceptance is the durable receipt.
    logger.warn('Webhook diagnostic write unavailable');
  }
}

async function list(owner, workflow, result, limit) {
  return (await pool.query(`SELECT d.event_id, d.recorded_at, d.result, d.execution_id
    FROM public.workflow_webhooks w JOIN public.webhook_diagnostics d ON d.webhook_id=w.id
    WHERE w.user_id=$1 AND w.workflow_id=$2 AND ($3::text IS NULL OR d.result=$3)
      AND d.recorded_at >= statement_timestamp() - $4 * interval '1 day'
    ORDER BY d.event_id DESC LIMIT $5`, [owner, workflow, result ?? null, retention(), limit])).rows;
}

module.exports = { record, list, outcomes, retention };
