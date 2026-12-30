const { randomBytes, randomUUID } = require('node:crypto');
const pool = require('../../config/db');
const { readFlag, profile } = require('../../config/env');
const { HttpError, idParams } = require('../../utils/httpErrors');
const { readCredentialKey, seal, unseal } = require('../../utils/credentialCipher');
const { keyId } = require('../auth/apiKeySecret');
const { validEnvelope, verifySignature } = require('./webhookSignature');
const { readTriggerInputs } = require('./workflowInputs');
const { triggerWorkflow } = require('../execution/execution.service');
const logger = require('../../observability/logger');

const fields = 'id, workflow_id, version, created_at, rotated_at, revoked_at';
const context = (owner, workflow) => JSON.stringify(['webhook', owner, workflow]);

function unauthorized() {
  return new HttpError(401, 'Invalid webhook authentication');
}

async function management(app) {
  const master = readCredentialKey();
  const enabled = readFlag('WEBHOOKS_ENABLED', false);
  const { user, workflowRead, workflowWrite } = app.apiLimits;
  const schema = { params: idParams };

  app.get('/:id/webhook', { schema, preHandler: [app.authenticate, user, workflowRead] }, async req => {
    const { rows: [hook] } = await pool.query(`SELECT ${fields} FROM public.workflow_webhooks
      WHERE user_id = $1 AND workflow_id = $2`, [req.user.id, req.params.id]);
    return { webhook: hook ?? null, delivery_enabled: enabled };
  });
  app.put('/:id/webhook', { schema, preHandler: [app.authenticate, user, workflowWrite] }, async req => {
    if (!master) throw new HttpError(503, 'Webhook encryption is not configured');
    const owner = req.user.id;
    const workflow = req.params.id;
    const secret = randomBytes(32).toString('base64url');
    const { rows: [hook] } = await pool.query(
      `INSERT INTO public.workflow_webhooks (id, user_id, workflow_id, secret_ciphertext)
       SELECT $1, user_id, id, $2 FROM public.workflows WHERE id = $3 AND user_id = $4 AND trigger_type = 'manual'
       ON CONFLICT (user_id, workflow_id) DO UPDATE SET secret_ciphertext = EXCLUDED.secret_ciphertext,
         version = workflow_webhooks.version + 1, rotated_at = statement_timestamp(), revoked_at = NULL
       RETURNING ${fields}`, [randomUUID(), seal(master, context(owner, workflow), secret), workflow, owner]);
    if (!hook) throw new HttpError(404, 'Manual workflow not found');
    logger.info({ ownerId: owner, webhookId: hook.id, version: hook.version }, 'Webhook secret issued');
    return { ...hook, secret };
  });
  app.delete('/:id/webhook', { schema, preHandler: [app.authenticate, user, workflowWrite] }, async (req, reply) => {
    const { rows: [hook] } = await pool.query(
      `UPDATE public.workflow_webhooks SET revoked_at = COALESCE(revoked_at, statement_timestamp())
       WHERE user_id = $1 AND workflow_id = $2 RETURNING id`, [req.user.id, req.params.id]);
    if (!hook) throw new HttpError(404, 'Webhook not found');
    logger.info({ ownerId: req.user.id, webhookId: hook.id }, 'Webhook revoked');
    return reply.code(204).send();
  });
}

async function deliveries(app) {
  if (!readFlag('WEBHOOKS_ENABLED', false)) return;
  if (readFlag('ORQESTRA_HOSTED_STAGING', false) || profile() === 'production' && !readFlag('PRIVATE_WEBHOOK_INGRESS', false)) {
    throw new Error('Webhook delivery requires explicitly configured private ingress');
  }
  const master = readCredentialKey();
  if (!master) throw new Error('Webhook delivery requires CREDENTIAL_ENCRYPTION_KEY');
  app.removeAllContentTypeParsers();
  app.addContentTypeParser('application/json', { parseAs: 'buffer' }, (_req, body, done) => done(null, body));
  app.post('/:id', {
    bodyLimit: 16384,
    schema: { params: { type: 'object', required: ['id'], properties: { id: { type: 'string', pattern: keyId.source } } } }
  }, async (req, reply) => {
    const timestamp = req.headers['x-orqestra-timestamp'];
    const delivery = req.headers['x-orqestra-delivery'];
    const signed = req.headers['x-orqestra-signature'];
    if (!Buffer.isBuffer(req.body) || !validEnvelope(timestamp, delivery, signed)) throw unauthorized();
    const { rows: [hook] } = await pool.query(
      `SELECT k.* FROM public.workflow_webhooks k
       JOIN public.workflows w ON w.id = k.workflow_id AND w.user_id = k.user_id
       WHERE k.id = $1 AND k.revoked_at IS NULL AND w.trigger_type = 'manual'`, [req.params.id]);
    if (!hook || !verifySignature(unseal(master, context(hook.user_id, hook.workflow_id), hook.secret_ciphertext),
      timestamp, delivery, signed, req.body)) throw unauthorized();
    let payload;
    try {
      payload = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(req.body));
    } catch {
      throw new HttpError(400, 'Invalid JSON payload');
    }
    req.user = { id: hook.user_id };
    const { user, triggerRequest, triggerAdmission } = app.apiLimits;
    await user(req, reply);
    await triggerRequest(req, reply);
    const inputs = readTriggerInputs(payload, true);
    const accepted = await triggerWorkflow(hook.workflow_id, hook.user_id, delivery,
      () => triggerAdmission(req, reply), inputs, {
        operation: 'execution.webhook.' + hook.id,
        async authorize(db) {
          const { rowCount } = await db.query(
            `SELECT k.id FROM public.workflow_webhooks k JOIN public.workflows w
             ON w.id = k.workflow_id AND w.user_id = k.user_id
             WHERE k.id = $1 AND k.version = $2 AND k.revoked_at IS NULL AND w.trigger_type = 'manual'
             FOR SHARE OF k FOR NO KEY UPDATE OF w`, [hook.id, hook.version]);
          if (!rowCount || !validEnvelope(timestamp, delivery, signed)) throw unauthorized();
        }
      });
    logger.info({ webhookId: hook.id, executionId: accepted.execution_id }, 'Webhook delivery accepted');
    return reply.code(202).send(accepted);
  });
}

module.exports = { management, deliveries };
