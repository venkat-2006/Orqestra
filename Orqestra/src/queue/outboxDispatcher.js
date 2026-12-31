const { randomUUID } = require('node:crypto');
const { setTimeout: pause } = require('node:timers/promises');
const pool = require('../config/db');
const transaction = require('../config/transaction');
const logger = require('../observability/logger');
const { createExecutionPublisher } = require('./executionQueue');
const { createDeadLetterPublisher } = require('../deadletter/deadLetterQueue');
const { createQueueSession } = require('./queueSession');
const { reconcileExecutions, reconcileNotices } = require('../deadletter/reconciler');

async function claim(kind) {
  const result = await pool.query(`
    WITH candidate AS (
      SELECT o.id, e.workflow_id, e.user_id, e.queue_job_id,
             COALESCE(e.attempts_started, 0) > 0 OR e.status IN ('running','success','failed') AS evidence_only
      FROM execution_outbox o
      LEFT JOIN executions e ON e.id = o.execution_id
      LEFT JOIN execution_failures f ON f.execution_id = o.execution_id AND o.kind = 'dlq.publish'
      WHERE o.kind = $2 AND o.published_at IS NULL AND o.cancelled_at IS NULL
        AND o.available_at <= NOW()
        AND (o.lease_expires_at IS NULL OR o.lease_expires_at <= NOW())
        AND ((o.kind = 'execution.enqueue' AND e.execution_version = 1 AND e.queue_job_id = 'execution-' || e.id::text)
          OR (o.kind = 'dlq.publish' AND f.execution_id IS NOT NULL))
      ORDER BY o.available_at, o.id
      LIMIT 1 FOR UPDATE OF o SKIP LOCKED
    )
    UPDATE execution_outbox o
    SET lease_token = $1, lease_expires_at = NOW() + INTERVAL '30 seconds',
        attempt_count = attempt_count + 1
    FROM candidate c WHERE o.id = c.id
    RETURNING o.id, o.execution_id, o.lease_token, c.workflow_id, c.user_id, c.queue_job_id, c.evidence_only
  `, [randomUUID(), kind]);
  return result.rows[0];
}

async function acknowledge(intent, kind) {
  await transaction(async client => {
    await client.query("SET LOCAL lock_timeout = '2s'");
    // Keep execution -> outbox lock order consistent with reconciliation.
    await client.query('SELECT id FROM executions WHERE id = $1 FOR UPDATE', [intent.execution_id]);
    const published = await client.query(`
      UPDATE execution_outbox
      SET published_at = NOW(), lease_token = NULL, lease_expires_at = NULL
      WHERE id = $1 AND lease_token = $2 AND published_at IS NULL AND cancelled_at IS NULL
    `, [intent.id, intent.lease_token]);
    if (!published.rowCount) return;
    if (kind === 'dlq.publish') {
      await client.query('UPDATE executions SET moved_to_dlq = TRUE WHERE id = $1 AND execution_version = 1',
        [intent.execution_id]);
    } else {
      await client.query("UPDATE executions SET status = 'queued' WHERE id = $1 AND status = 'pending'",
        [intent.execution_id]);
    }
  });
}

async function mayPublishExecution(intent) {
  const result = await pool.query(`
    SELECT 1 FROM execution_outbox o JOIN executions e ON e.id = o.execution_id
    WHERE o.id = $1 AND o.lease_token = $2 AND o.lease_expires_at > clock_timestamp()
      AND o.published_at IS NULL AND o.cancelled_at IS NULL
      AND e.execution_version = 1 AND COALESCE(e.attempts_started, 0) = 0
      AND e.queue_job_id = 'execution-' || e.id::text
      AND e.status IN ('pending','queued')
      AND NOT EXISTS (SELECT FROM execution_steps s
        WHERE s.execution_id = e.id AND s.checkpoint_key IS NOT NULL)
  `, [intent.id, intent.lease_token]);
  return result.rowCount > 0;
}

async function dispatchOne(publisher, kind = 'execution.enqueue') {
  const intent = await claim(kind);
  if (!intent) return false;

  try {
    await publisher.publish(intent, () => mayPublishExecution(intent));
  } catch (error) {
    await pool.query(`
      UPDATE execution_outbox
      SET available_at = NOW() + INTERVAL '5 seconds', lease_token = NULL, lease_expires_at = NULL
      WHERE id = $1 AND lease_token = $2 AND published_at IS NULL AND cancelled_at IS NULL
    `, [intent.id, intent.lease_token]);
    throw error;
  }

  // A failed acknowledgment leaves the lease for a later dispatcher to recover.
  await acknowledge(intent, kind);
  return true;
}

async function dispatchBatch(publisher, kind, signal) {
  let healthy = true;
  try {
    for (let i = 0; i < 20 && !signal.aborted; i++) {
      if (!await dispatchOne(publisher, kind)) break;
    }
  } catch {
    healthy = false;
    logger.error({ kind }, 'Outbox dispatch failed');
  } finally {
    await publisher.close().catch(() => logger.error({ kind }, 'Outbox publisher close failed'));
  }
  return healthy;
}

async function run(signal, status, heartbeats) {
  let executionCursor = 0;
  let noticeCursor = 0;
  let nextReconcile = 0;
  while (!signal.aborted) {
    const results = await Promise.all([
      dispatchBatch(createExecutionPublisher(), 'execution.enqueue', signal),
      dispatchBatch(createDeadLetterPublisher(), 'dlq.publish', signal)
    ]);
    status.dispatch = results.every(Boolean) ? Date.now() : 0;
    if (!status.dispatch) heartbeats.dispatch.failure();
    if (Date.now() >= nextReconcile && !signal.aborted) {
      const session = createQueueSession();
      try {
        const batch = await reconcileExecutions(session, executionCursor);
        executionCursor = batch.cursor;
        if (batch.deferredLocks) logger.warn({ count: batch.deferredLocks }, 'Reconciliation deferred locked executions');
        if (!batch.redisUnavailable) {
          noticeCursor = await reconcileNotices(session, noticeCursor);
          status.reconcile = Date.now();
        } else {
          status.reconcile = 0;
          heartbeats.reconcile.failure();
          logger.warn('Queue evidence unavailable during reconciliation');
        }
      } catch {
        status.reconcile = 0;
        heartbeats.reconcile.failure();
        logger.error('Execution reconciliation pass failed');
      } finally {
        nextReconcile = Date.now() + 10000;
        await session.close().catch(() => logger.error('Reconciliation session close failed'));
      }
    }
    await pause(1000, undefined, { signal }).catch(error => {
      if (error.name !== 'AbortError') throw error;
    });
  }
}

if (require.main === module) {
  const alerts = require('../modules/execution/executionAlerts');
  const alertOrigin = alerts.settings();
  // Validate shared Redis configuration before entering the service loop.
  const { redisOptions, redisPrefix } = require('./redisConfig');
  redisOptions();
  redisPrefix();
  const controller = new AbortController();
  const status = { dispatch: 0, reconcile: 0 };
  const { startHeartbeat } = require('../observability/heartbeat');
  const redis = require('./boundedRedis').createBoundedRedis();
  const heartbeats = {
    dispatch: startHeartbeat('dispatcher', () => ({ state: Date.now() - status.dispatch < 20000 ? 'ready' : 'degraded' }), redis, false),
    reconcile: startHeartbeat('reconciler', () => ({ state: Date.now() - status.reconcile < 25000 ? 'ready' : 'degraded' }), redis, false)
  };
  const lifetime = Promise.all([run(controller.signal, status, heartbeats), alerts.run(controller.signal, alertOrigin)]).catch(() => {
    controller.abort();
    logger.error('Outbox process stopped unexpectedly');
    process.exitCode = 1;
  }).finally(async () => {
    await Promise.all([heartbeats.dispatch.close(), heartbeats.reconcile.close(), pool.end()]);
    redis.disconnect();
  });
  require('../config/shutdown').onShutdown(async () => {
    controller.abort();
    await lifetime;
  });
}

module.exports = { dispatchOne };
