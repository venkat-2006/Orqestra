const { randomUUID } = require('node:crypto');
const pool = require('../config/db');
const logger = require('../observability/logger');
const { createExecutionPublisher } = require('./executionQueue');

async function claim() {
  const token = randomUUID();
  const result = await pool.query(`
    WITH candidate AS (
      SELECT o.id, e.workflow_id, e.user_id, e.queue_job_id
      FROM execution_outbox o
      JOIN executions e ON e.id = o.execution_id
      WHERE o.kind = 'execution.enqueue' AND o.published_at IS NULL
        AND o.available_at <= NOW()
        AND (o.lease_expires_at IS NULL OR o.lease_expires_at <= NOW())
        AND e.execution_version = 1 AND e.queue_job_id IS NOT NULL
      ORDER BY o.available_at, o.id
      LIMIT 1 FOR UPDATE OF o SKIP LOCKED
    )
    UPDATE execution_outbox o
    SET lease_token = $1, lease_expires_at = NOW() + INTERVAL '30 seconds',
        attempt_count = attempt_count + 1
    FROM candidate c WHERE o.id = c.id
    RETURNING o.id, o.execution_id, o.lease_token, c.workflow_id, c.user_id, c.queue_job_id
  `, [token]);
  return result.rows[0];
}

async function acknowledge(intent) {
  await pool.query(`
    WITH published AS (
      UPDATE execution_outbox
      SET published_at = NOW(), lease_token = NULL, lease_expires_at = NULL
      WHERE id = $1 AND lease_token = $2 AND published_at IS NULL
      RETURNING execution_id
    )
    UPDATE executions e SET status = 'queued'
    FROM published p WHERE e.id = p.execution_id AND e.status = 'pending'
  `, [intent.id, intent.lease_token]);
}

async function dispatchOne(publisher) {
  const intent = await claim();
  if (!intent) return false;

  try {
    await publisher.publish(intent);
  } catch (error) {
    await pool.query(`
      UPDATE execution_outbox
      SET available_at = NOW() + INTERVAL '5 seconds', lease_token = NULL, lease_expires_at = NULL
      WHERE id = $1 AND lease_token = $2 AND published_at IS NULL
    `, [intent.id, intent.lease_token]);
    throw error;
  }

  // Leave the lease in place if acknowledgment itself fails. A later claim
  // resubmits the same job ID and can acknowledge the retained Redis job.
  await acknowledge(intent);
  return true;
}

async function run() {
  let busy = false;
  const tick = async () => {
    if (busy) return;
    busy = true;
    const publisher = createExecutionPublisher();
    try {
      for (let i = 0; i < 20; i++) {
        if (!await dispatchOne(publisher)) break;
      }
    } catch {
      logger.error('Execution outbox dispatch failed');
    } finally {
      try {
        await publisher.close();
      } catch {
        logger.error('Execution queue publisher close failed');
      }
      busy = false;
    }
  };
  setInterval(tick, 1000);
  await tick();
}

if (require.main === module) run();

module.exports = { dispatchOne };
