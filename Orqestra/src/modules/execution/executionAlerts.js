const { setTimeout: pause } = require('node:timers/promises');
const { performance } = require('node:perf_hooks');
const pool = require('../../config/db');
const transaction = require('../../config/transaction');
const { readFlag } = require('../../config/env');
const { HttpError } = require('../../utils/httpErrors');
const httpAction = require('../../engine/actions/httpAction');
const { validReference, resolveBearer } = require('../auth/workflowCredentials');
const logger = require('../../observability/logger');

function settings(env = process.env) {
  if (!readFlag('EXECUTION_ALERTS_ENABLED', false, env)) return null;
  const raw = env.ALERT_DASHBOARD_ORIGIN;
  const url = URL.canParse(raw) && new URL(raw);
  if (!url || raw !== url.origin ||
      (url.protocol !== 'https:' && !(url.protocol === 'http:' && url.hostname === '127.0.0.1'))) {
    throw new Error('ALERT_DASHBOARD_ORIGIN must be an HTTPS origin or a loopback HTTP origin');
  }
  return url.origin;
}

function stepFor(configuration, message) {
  const { integration, url, channel, credential } = configuration;
  return {
    url, integration, credential, method: 'POST', timeout: 10000,
    body: integration === 'slack-message' ? { channel, text: message } : { content: message }
  };
}

async function update(owner, body) {
  let configuration = {};
  if (body.enabled) {
    configuration = body.destination;
    try {
      if (!validReference(configuration?.credential)) throw new Error();
      const prepared = httpAction.prepare(stepFor(configuration, 'Orqestra alert'));
      if (!prepared.provider) throw new Error();
      await resolveBearer(owner, configuration.credential, prepared.url.origin);
    } catch {
      throw new HttpError(400, 'Choose an approved destination and an available versioned credential');
    }
  }
  await pool.query(`
    INSERT INTO execution_alert_preferences (user_id, enabled, retry_exhaustion_only, configuration)
    VALUES ($1, $2, $3, $4)
    ON CONFLICT (user_id) DO UPDATE SET enabled=EXCLUDED.enabled,
      retry_exhaustion_only=EXCLUDED.retry_exhaustion_only, configuration=EXCLUDED.configuration,
      enabled_at=statement_timestamp(), version=execution_alert_preferences.version+1
    WHERE (execution_alert_preferences.enabled, execution_alert_preferences.retry_exhaustion_only,
           execution_alert_preferences.configuration) IS DISTINCT FROM
          (EXCLUDED.enabled, EXCLUDED.retry_exhaustion_only, EXCLUDED.configuration)
  `, [owner, body.enabled, body.retry_exhaustion_only ?? false, configuration]);
}

async function list(owner, available) {
  const [{ rows: [preference] }, { rows: deliveries }] = await Promise.all([
    pool.query(`SELECT enabled, retry_exhaustion_only, configuration AS destination
      FROM execution_alert_preferences WHERE user_id=$1`, [owner]),
    pool.query(`SELECT execution_id, workflow_id, kind, state, attempts, created_at, finished_at
      FROM execution_alert_deliveries WHERE user_id=$1 ORDER BY execution_id DESC LIMIT 25`, [owner])
  ]);
  return { available, preference: preference ?? { enabled: false, retry_exhaustion_only: false, destination: {} }, deliveries };
}

async function routes(app, { origin }) {
  const { user, workflowRead, workflowWrite } = app.apiLimits;
  const body = { type: 'object', required: ['enabled'], properties: {
    enabled: { type: 'boolean' },
    retry_exhaustion_only: { type: 'boolean' },
    destination: { type: 'object', additionalProperties: false, required: ['integration', 'url', 'credential'], properties: {
      integration: { enum: ['slack-message', 'discord-webhook'] },
      url: { type: 'string', maxLength: 128 },
      channel: { type: 'string', pattern: '^[CGD][A-Z0-9]{8,31}$' },
      credential: { type: 'object', additionalProperties: false, required: ['id', 'version'], properties: {
        id: { type: 'string', maxLength: 36 }, version: { type: 'integer', minimum: 1, maximum: 2147483647 }
      } }
    } }
  } };
  app.get('/', { preHandler: [app.authenticate, user, workflowRead] }, req => list(req.user.id, Boolean(origin)));
  app.put('/', { preHandler: [app.authenticate, user, workflowWrite], schema: { body } }, async (req, reply) => {
    if (!origin && req.body.enabled) throw new HttpError(503, 'Execution alerts are disabled on this installation');
    await update(req.user.id, req.body);
    return reply.code(204).send();
  });
}

async function discover() {
  await pool.query(`
    INSERT INTO execution_alert_deliveries (execution_id, workflow_id, user_id, preference_version, kind)
    SELECT e.id, e.workflow_id, e.user_id, p.version,
      CASE WHEN e.failure_code IN ('processor_budget_exhausted','infrastructure_retry_exhausted')
        THEN 'retry_exhausted' ELSE 'workflow_failure' END
    FROM executions e JOIN execution_alert_preferences p ON p.user_id=e.user_id
    WHERE e.execution_version=1 AND e.status='failed' AND p.enabled AND e.finished_at >= p.enabled_at
      AND e.finished_at >= statement_timestamp()::timestamp - interval '24 hours'
      AND (NOT p.retry_exhaustion_only OR e.failure_code IN ('processor_budget_exhausted','infrastructure_retry_exhausted'))
      AND NOT EXISTS (SELECT 1 FROM execution_alert_deliveries d WHERE d.execution_id=e.id)
    ORDER BY e.finished_at, e.id LIMIT 100
    ON CONFLICT (execution_id) DO NOTHING
  `);
}

async function maintain() {
  await pool.query(`UPDATE execution_alert_deliveries SET state='uncertain', finished_at=statement_timestamp()
    WHERE state='sending' AND ready_at <= statement_timestamp()`);
  await pool.query(`UPDATE execution_alert_deliveries d SET state='cancelled', finished_at=statement_timestamp()
    WHERE d.state='pending' AND (d.created_at < statement_timestamp() - interval '24 hours'
      OR NOT EXISTS (SELECT 1 FROM execution_alert_preferences p
        WHERE p.user_id=d.user_id AND p.enabled AND p.version=d.preference_version))`);
  await pool.query(`DELETE FROM execution_alert_deliveries WHERE execution_id IN (
    SELECT execution_id FROM execution_alert_deliveries
    WHERE finished_at < statement_timestamp() - interval '30 days' ORDER BY finished_at LIMIT 500)`);
}

async function claim() {
  return transaction(async db => {
    const { rows: [candidate] } = await db.query(`
      SELECT d.execution_id, d.workflow_id, d.user_id, d.kind, d.attempts, p.configuration
      FROM execution_alert_deliveries d JOIN execution_alert_preferences p ON p.user_id=d.user_id
      WHERE d.state='pending' AND d.ready_at <= statement_timestamp() AND d.attempts < 3
        AND p.enabled AND p.version=d.preference_version AND p.next_send_at <= statement_timestamp()
      ORDER BY d.ready_at, d.execution_id LIMIT 1 FOR UPDATE OF d,p SKIP LOCKED
    `);
    if (!candidate) return null;
    await db.query(`UPDATE execution_alert_preferences
      SET next_send_at=statement_timestamp() + interval '1 minute' WHERE user_id=$1`, [candidate.user_id]);
    await db.query(`UPDATE execution_alert_deliveries
      SET state='sending', attempts=attempts+1, ready_at=statement_timestamp() + interval '1 minute'
      WHERE execution_id=$1`, [candidate.execution_id]);
    return { ...candidate, attempts: candidate.attempts + 1 };
  });
}

async function dispatchAlert(origin, { send = httpAction, resolve = resolveBearer } = {}) {
  const claimedAt = performance.now();
  const delivery = await claim();
  if (!delivery) return false;
  const { execution_id: execution, workflow_id: workflow, user_id: owner, attempts, configuration } = delivery;
  const summary = delivery.kind === 'retry_exhausted' ? 'Retry budget exhausted' : 'Workflow failed';
  const step = stepFor(configuration,
    `Orqestra: ${summary}. Workflow #${workflow}, execution #${execution}. ${origin}/dashboard/#executions/${execution}`);
  let state = 'sent';
  let retryDelay = 60;
  let bearerCredential;
  try {
    const prepared = httpAction.prepare(step);
    bearerCredential = await resolve(owner, step.credential, prepared.url.origin);
  } catch {
    state = 'cancelled';
  }
  if (state === 'sent') {
    if (performance.now() - claimedAt >= 40000) return true;
    const active = await pool.query(`SELECT 1 FROM execution_alert_deliveries d
      JOIN execution_alert_preferences p ON p.user_id=d.user_id
      WHERE d.execution_id=$1 AND d.attempts=$2 AND d.state='sending'
        AND d.ready_at > clock_timestamp() + interval '12 seconds'
        AND p.enabled AND p.version=d.preference_version`, [execution, attempts]);
    if (performance.now() - claimedAt >= 40000) return true;
    if (!active.rowCount) state = 'cancelled';
  }
  if (state === 'sent') {
    try {
      await send(step, { bearerCredential });
    } catch (error) {
      // An explicitly rejected provider request is safe to retry. Timeouts, lost acknowledgments and
      // abandoned send intents are uncertain. Treat them as terminal rather than repeat a side effect.
      retryDelay = Math.max(60, error.providerRetryAfter ?? 60);
      state = error.providerRateLimited ? (attempts < 3 && retryDelay <= 3600 ? 'pending' : 'exhausted') : 'uncertain';
    }
  }
  await pool.query(`UPDATE execution_alert_deliveries SET state=$3,
    ready_at=statement_timestamp() + make_interval(secs => $4),
    finished_at=CASE WHEN $3='pending' THEN NULL ELSE statement_timestamp() END
    WHERE execution_id=$1 AND attempts=$2 AND state='sending'`, [execution, attempts, state, retryDelay]);
  return true;
}

async function run(signal, origin) {
  if (!origin) return;
  while (!signal.aborted) {
    try {
      await maintain();
      await discover();
      for (let count = 0; count < 10 && !signal.aborted; count++) {
        if (!await dispatchAlert(origin)) break;
      }
    } catch {
      logger.error('Execution alert pass failed');
    }
    await pause(5000, undefined, { signal }).catch(error => {
      if (error.name !== 'AbortError') throw error;
    });
  }
}

module.exports = { routes, settings, run, maintain, discover, dispatchAlert };
