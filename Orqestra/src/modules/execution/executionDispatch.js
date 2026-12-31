const { CronExpressionParser } = require('cron-parser');
const transaction = require('../../config/transaction');
const { HttpError } = require('../../utils/httpErrors');
const { MANUAL_TRIGGER_OPERATION, describeManualRequest } = require('./manualIdempotency');
const { resolveInputs } = require('../workflow/workflowInputs');
const { readInteger } = require('../../config/env');

const dailyQuota = readInteger('EXECUTION_DAILY_QUOTA', 0, 0, 100000);
const activeLimit = readInteger('EXECUTION_ACTIVE_OWNER_LIMIT', 25, 1, 10000);

async function reserveExecution(client, userId) {
  // Every intake path locks the workflow before taking this shared owner lock.
  await client.query("SET LOCAL lock_timeout = '5s'");
  await client.query('SELECT pg_advisory_xact_lock(541200, $1)', [userId]);
  const { rowCount: atCapacity } = await client.query(`SELECT 1 FROM executions
    WHERE user_id=$1 AND execution_version=1 AND status IN ('pending','queued','running')
    OFFSET $2 LIMIT 1`, [userId, activeLimit - 1]);
  if (atCapacity) return 'Active execution limit reached';
  if (!dailyQuota) return null;
  const { rowCount } = await client.query(
    `INSERT INTO public.execution_daily_quota (user_id, utc_day, accepted)
     VALUES ($1, (statement_timestamp() AT TIME ZONE 'UTC')::date, 1)
     ON CONFLICT (user_id, utc_day) DO UPDATE SET accepted = execution_daily_quota.accepted + 1
     WHERE execution_daily_quota.accepted < $2`, [userId, dailyQuota]);
  return rowCount === 1 ? null : 'Daily execution quota exhausted';
}

async function insertIntent(client, workflow, occurrence = null, inputs, triggerSource = null) {
  let snapshot = workflow.config;
  if (snapshot && Object.hasOwn(snapshot, 'editor_layout')) {
    const { editor_layout: _layout, ...definition } = snapshot;
    snapshot = definition;
  }
  if (Array.isArray(snapshot?.steps) && snapshot.steps.some(step => step.type === 'branch' || step.type === 'http' && step.credential)) {
    snapshot = { ...snapshot, execution_features: snapshot.steps.some(step => step.type === 'http' && step.integration) ? 2 : 1 };
  }
  if (inputs !== undefined) snapshot = { ...snapshot, accepted_inputs: inputs };
  // The caller holds the workflow row lock. Read the revision in a fresh statement.
  const { rows: [{ revision }] } = await client.query(
    'SELECT max(number) AS revision FROM workflow_revisions WHERE workflow_id = $1', [workflow.id]);
  const { rows: [execution] } = await client.query(
    `INSERT INTO executions (workflow_id, user_id, status, execution_version, workflow_snapshot, scheduled_for, started_at,
       workflow_revision_number, trigger_source)
     VALUES ($1, $2, 'pending', 1, $3, $4, NULL, $5, $6)
     RETURNING id`,
    [workflow.id, workflow.user_id, snapshot, occurrence, revision, triggerSource]
  );
  await client.query('UPDATE executions SET queue_job_id = $2 WHERE id = $1',
    [execution.id, 'execution-' + execution.id]);
  await client.query("INSERT INTO execution_outbox (execution_id, kind) VALUES ($1, 'execution.enqueue')",
    [execution.id]);
  return execution.id;
}

function acceptManual(workflowId, userId, key, admit, inputs = {}, source) {
  return transaction(async client => {
    if (source) await source.authorize(client);
    let scope;
    let fingerprint;
    if (key !== undefined) {
      const request = describeManualRequest(workflowId, key, inputs);
      const operation = source?.operation ?? MANUAL_TRIGGER_OPERATION;
      scope = [userId, operation, request.keyDigest];
      fingerprint = request.fingerprint;
      // Lock even on a miss. The next statement gets a fresh READ COMMITTED snapshot.
      // A hash collision can delay a request, but the exact scope below decides identity.
      await client.query("SET LOCAL lock_timeout = '5s'");
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',
        [JSON.stringify([userId, operation, request.keyDigest.toString('hex')])]);
      const { rows: [receipt] } = await client.query(
        `SELECT request_fingerprint, execution_id FROM public.api_idempotency
         WHERE user_id = $1 AND operation = $2 AND key_digest = $3`, scope
      );
      if (receipt) {
        if (!receipt.request_fingerprint.equals(fingerprint)) {
          throw new HttpError(409, 'Idempotency-Key already used for a different request');
        }
        source?.onReplay?.();
        return receipt.execution_id;
      }
    }
    const { rows: [workflow] } = await client.query(
      'SELECT id, user_id, trigger_type, config FROM workflows WHERE id = $1 AND user_id = $2 FOR KEY SHARE',
      [workflowId, userId]
    );
    if (!workflow) return null;
    const resolved = resolveInputs(workflow.config, workflow.trigger_type, inputs);
    const denial = await reserveExecution(client, userId);
    if (denial) throw new HttpError(429, denial);
    const executionId = await insertIntent(client, workflow, null, resolved, source ? 'webhook' : null);
    if (scope) {
      await client.query(`INSERT INTO public.api_idempotency
        (user_id, operation, key_digest, request_fingerprint, execution_id) VALUES ($1, $2, $3, $4, $5)`,
      [...scope, fingerprint, executionId]);
    }
    // Gate only new executions, while a denial can still roll back every database write.
    if (admit) await admit();
    return executionId;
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
    if (await reserveExecution(client, workflow.user_id)) {
      await client.query('UPDATE workflows SET next_run_at = $2 WHERE id = $1', [workflowId, nextRun]);
      return null;
    }
    const id = await insertIntent(client, workflow, occurrence);
    await client.query('UPDATE workflows SET last_run_at = NOW(), next_run_at = $2 WHERE id = $1',
      [workflowId, nextRun]);
    return id;
  });
}

module.exports = { acceptManual, acceptOccurrence };
