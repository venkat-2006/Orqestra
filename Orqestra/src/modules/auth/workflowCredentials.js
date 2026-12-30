const { randomUUID } = require('node:crypto');
const pool = require('../../config/db');
const transaction = require('../../config/transaction');
const { HttpError } = require('../../utils/httpErrors');
const { readCredentialKey, seal, unseal } = require('../../utils/credentialCipher');
const ActionError = require('../../engine/actions/ActionError');
const { allowedUrl } = require('../../engine/actions/httpPolicy');
const logger = require('../../observability/logger');
const { keyId } = require('./apiKeySecret');

const fields = 'id, name, origin, version, created_at, updated_at, revoked_at';
const context = (owner, id, origin, version) => JSON.stringify(['http-bearer', owner, id, origin, version]);

function validReference(reference) {
  return reference && Object.keys(reference).length === 2 && typeof reference.id === 'string' &&
    keyId.test(reference.id) && Number.isInteger(reference.version) && reference.version >= 1 &&
    reference.version <= 2147483647;
}

async function resolveBearer(owner, reference, origin) {
  const key = readCredentialKey();
  if (!key || !validReference(reference)) throw new ActionError('HTTP credential unavailable');
  const { rows: [row] } = await pool.query(`SELECT ciphertext FROM public.workflow_credentials
    WHERE id = $1 AND user_id = $2 AND version = $3 AND origin = $4 AND revoked_at IS NULL`,
  [reference.id, owner, reference.version, origin]);
  if (!row) throw new ActionError('HTTP credential unavailable');
  try {
    return unseal(key, context(owner, reference.id, origin, reference.version), row.ciphertext);
  } catch {
    throw new ActionError('HTTP credential unavailable');
  }
}

function validate(body) {
  const name = body.name.trim();
  if (!name || /[\x00-\x1f\x7f]/.test(name) || !/^[A-Za-z0-9._~+/-]+=*$/.test(body.value)) {
    throw new HttpError(400, 'Invalid credential name or bearer value');
  }
  try {
    const url = allowedUrl(body.origin);
    if (url.protocol !== 'https:' || url.origin + '/' !== url.href) throw new Error();
    return { name, origin: url.origin };
  } catch {
    throw new HttpError(400, 'Credential origin must be an allowlisted HTTPS origin');
  }
}

async function write(owner, body, id) {
  const key = readCredentialKey();
  if (!key) throw new HttpError(503, 'Credential encryption is not configured');
  const { name, origin } = validate(body);
  const credential = await transaction(async db => {
    if (id) {
      const { rows: [previous] } = await db.query(`SELECT version, origin FROM public.workflow_credentials
        WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL FOR UPDATE`, [id, owner]);
      if (!previous) throw new HttpError(404, 'Credential not found');
      if (origin !== previous.origin) throw new HttpError(409, 'Create another credential to change the allowed origin');
      const version = previous.version + 1;
      const { rows: [updated] } = await db.query(`UPDATE public.workflow_credentials SET
        name = $3, version = $4, ciphertext = $5, updated_at = statement_timestamp()
        WHERE id = $1 AND user_id = $2 RETURNING ${fields}`,
      [id, owner, name, version, seal(key, context(owner, id, origin, version), body.value)]);
      return updated;
    }
    await db.query('SELECT pg_advisory_xact_lock($1, $2)', [104982, owner]);
    const { rows: [usage] } = await db.query(
      'SELECT count(*)::int AS total FROM public.workflow_credentials WHERE user_id = $1', [owner]);
    if (usage.total >= 200) throw new HttpError(409, 'Credential lifetime limit reached');
    const generated = randomUUID();
    const { rows: [created] } = await db.query(`INSERT INTO public.workflow_credentials
      (id, user_id, name, origin, ciphertext) VALUES ($1, $2, $3, $4, $5) RETURNING ${fields}`,
    [generated, owner, name, origin, seal(key, context(owner, generated, origin, 1), body.value)]);
    return created;
  });
  logger.info({ ownerId: owner, credentialId: credential.id, version: credential.version }, 'Workflow credential saved');
  return credential;
}

async function routes(app) {
  readCredentialKey();
  const { user, workflowRead, workflowWrite } = app.apiLimits;
  const read = [app.authenticate, user, workflowRead];
  const modify = [app.authenticate, user, workflowWrite];
  const params = { type: 'object', required: ['id'], properties: { id: { type: 'string', pattern: keyId.source } } };
  const body = { type: 'object', required: ['name', 'origin', 'value'], properties: {
    name: { type: 'string', minLength: 1, maxLength: 80 },
    origin: { type: 'string', minLength: 1, maxLength: 512 },
    value: { type: 'string', minLength: 1, maxLength: 4096 }
  } };
  app.get('/', { preHandler: read }, async req => ({ credentials: (await pool.query(
    `SELECT ${fields} FROM public.workflow_credentials WHERE user_id = $1 ORDER BY created_at DESC, id`, [req.user.id])).rows }));
  app.post('/', { preHandler: modify, schema: { body } },
    async (req, reply) => reply.code(201).send(await write(req.user.id, req.body)));
  app.put('/:id', { preHandler: modify, schema: { params, body } },
    req => write(req.user.id, req.body, req.params.id));
  app.delete('/:id', { preHandler: modify, schema: { params } }, async (req, reply) => {
    const { rowCount } = await pool.query(`UPDATE public.workflow_credentials
      SET revoked_at = COALESCE(revoked_at, statement_timestamp()) WHERE id = $1 AND user_id = $2`, [req.params.id, req.user.id]);
    if (!rowCount) throw new HttpError(404, 'Credential not found');
    logger.info({ ownerId: req.user.id, credentialId: req.params.id }, 'Workflow credential revoked');
    return reply.code(204).send();
  });
}

module.exports = { routes, resolveBearer, validReference };
