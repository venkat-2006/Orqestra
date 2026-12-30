const pool = require('../../config/db');
const transaction = require('../../config/transaction');
const { HttpError } = require('../../utils/httpErrors');
const logger = require('../../observability/logger');
const { issueKey, parseKey, matchesKey } = require('./apiKeySecret');

const scopes = ['workflow:read', 'execution:trigger', 'execution:read'];
const fields = 'id, workflow_id, name, scopes, created_at, expires_at, revoked_at, last_used_at';

async function create(owner, { name, workflow_id, scopes, expires_in_days }) {
  name = name.trim();
  if (!name || /[\x00-\x1f\x7f]/.test(name)) throw new HttpError(400, 'Invalid API key name');
  const { id, plaintext, digest } = issueKey();
  const metadata = await transaction(async db => {
    await db.query('SELECT pg_advisory_xact_lock($1, $2)', [104981, owner]);
    const { rows: [workflow] } = await db.query(
      'SELECT id FROM public.workflows WHERE id = $1 AND user_id = $2 FOR KEY SHARE', [workflow_id, owner]);
    if (!workflow) throw new HttpError(404, 'Workflow not found');
    const { rows: [usage] } = await db.query(
      'SELECT count(*)::int AS total FROM public.developer_api_keys WHERE user_id = $1', [owner]);
    if (usage.total >= 500) throw new HttpError(409, 'API key lifetime limit reached');
    const { rows: [key] } = await db.query(
      `INSERT INTO public.developer_api_keys (id, user_id, workflow_id, name, scopes, key_digest, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, statement_timestamp() + $7 * interval '1 day')
       RETURNING ${fields}`, [id, owner, workflow_id, name, scopes, digest, expires_in_days]);
    return key;
  });
  logger.info({ ownerId: owner, keyId: id }, 'Developer API key created');
  return { ...metadata, key: plaintext };
}

async function list(owner) {
  return (await pool.query(`SELECT ${fields} FROM public.developer_api_keys
    WHERE user_id = $1 ORDER BY created_at DESC, id`, [owner])).rows;
}

async function revoke(owner, id) {
  const { rowCount } = await pool.query(`UPDATE public.developer_api_keys
    SET revoked_at = COALESCE(revoked_at, statement_timestamp()) WHERE id = $1 AND user_id = $2`, [id, owner]);
  if (!rowCount) throw new HttpError(404, 'API key not found');
  logger.info({ ownerId: owner, keyId: id }, 'Developer API key revoked');
}

async function authenticate(value) {
  const id = parseKey(value);
  if (!id) return null;
  const { rows: [key] } = await pool.query(
    `SELECT k.user_id, k.workflow_id, k.scopes, k.key_digest FROM public.developer_api_keys k
      JOIN public.workflows w ON w.id = k.workflow_id AND w.user_id = k.user_id
      WHERE k.id = $1 AND k.revoked_at IS NULL AND k.expires_at > statement_timestamp()`, [id]);
  if (!key || !matchesKey(value, key.key_digest)) return null;
  return { id, owner: key.user_id, workflowId: key.workflow_id, scopes: key.scopes };
}

async function recordUse(id) {
  await pool.query(`UPDATE public.developer_api_keys SET last_used_at = statement_timestamp()
    WHERE id = $1 AND (last_used_at IS NULL OR last_used_at <= statement_timestamp() - interval '1 minute')`, [id]);
}

module.exports = { scopes, create, list, revoke, authenticate, recordUse };
