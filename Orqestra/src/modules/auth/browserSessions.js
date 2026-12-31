const { randomBytes, randomUUID } = require('node:crypto');
const pool = require('../../config/db');
const transaction = require('../../config/transaction');
const { digest, tokenPattern } = require('./oauthProvider');
const { HttpError } = require('../../utils/httpErrors');

const token = () => randomBytes(32).toString('base64url');
const sessionName = secure => secure ? '__Host-orqestra_session' : 'orqestra_local_session';
const attemptName = secure => secure ? '__Host-orqestra_oauth' : 'orqestra_local_oauth';
const duration = 12 * 60 * 60;
const cookie = (name, value, { secure }, age) =>
  name + '=' + value + '; Path=/; HttpOnly; SameSite=Lax; Max-Age=' + age + (secure ? '; Secure' : '');

function readCookie(req, name) {
  const header = req.headers.cookie;
  if (typeof header !== 'string') return null;
  const entries = header.split(';').map(part => part.trim()).filter(part => part.startsWith(name + '='));
  if (entries.length !== 1) return null;
  const value = entries[0].slice(name.length + 1);
  return tokenPattern.test(value) ? value : null;
}

async function readSession(value) {
  const { rows: [row] } = await pool.query(`SELECT u.id,u.email,u.created_at,s.created_at AS signed_in_at
    FROM public.browser_sessions s JOIN public.users u ON u.id=s.user_id
    WHERE s.token_digest=$1 AND s.revoked_at IS NULL AND s.expires_at>statement_timestamp()`, [digest(value)]);
  return row;
}

async function revoke(value) {
  if (value) await pool.query(`UPDATE public.browser_sessions SET revoked_at=statement_timestamp()
    WHERE token_digest=$1 AND revoked_at IS NULL`, [digest(value)]);
}

async function list(owner, current) {
  return (await pool.query(`SELECT id,created_at,expires_at,
    COALESCE(token_digest=$2, false) AS current FROM public.browser_sessions WHERE user_id=$1
    AND revoked_at IS NULL AND expires_at>statement_timestamp() ORDER BY created_at DESC,id`,
  [owner, current ? digest(current) : null])).rows;
}

async function revokeOne(owner, id, current) {
  return transaction(async db => {
    await db.query('SELECT pg_advisory_xact_lock(2690671, $1)', [owner]);
    const currentDigest = current ? digest(current) : null;
    await assertSession(db, { id: owner, session: currentDigest?.toString('hex') });
    const { rows: [row] } = await db.query(`UPDATE public.browser_sessions SET revoked_at=statement_timestamp()
      WHERE user_id=$1 AND id=$2 AND revoked_at IS NULL AND expires_at>statement_timestamp()
      RETURNING COALESCE(token_digest=$3,false) AS current`, [owner, id, currentDigest]);
    if (!row) throw new HttpError(404, 'Session not found');
    return row.current;
  });
}

async function revokeOthers(owner, current) {
  return transaction(async db => {
    await db.query('SELECT pg_advisory_xact_lock(2690671, $1)', [owner]);
    await assertSession(db, { id: owner, session: digest(current).toString('hex') });
    const result = await db.query(`UPDATE public.browser_sessions SET revoked_at=statement_timestamp()
      WHERE user_id=$1 AND token_digest<>$2 AND revoked_at IS NULL AND expires_at>statement_timestamp()`,
    [owner, digest(current)]);
    return result.rowCount;
  });
}

async function assertSession(db, actor) {
  if (!actor.session) return;
  const active = await db.query(`SELECT user_id FROM public.browser_sessions WHERE token_digest=$1
    AND user_id=$2 AND revoked_at IS NULL AND expires_at>statement_timestamp() FOR UPDATE`,
  [Buffer.from(actor.session, 'hex'), actor.id]);
  if (!active.rowCount) throw new HttpError(401, 'Authorization session ended');
}

async function unlink(actor, provider, configured) {
  return transaction(async db => {
    await db.query('SELECT pg_advisory_xact_lock(2690671, $1)', [actor.id]);
    await assertSession(db, actor);
    const { rows: [methods] } = await db.query(`SELECT password_hash,
      EXISTS(SELECT 1 FROM public.oauth_identities WHERE user_id=$1 AND provider=$2) AS linked,
      EXISTS(SELECT 1 FROM public.oauth_identities WHERE user_id=$1 AND provider<>$2 AND provider=ANY($3)) AS alternative
      FROM public.users WHERE id=$1`, [actor.id, provider, configured]);
    if (!methods?.linked) throw new HttpError(404, 'Provider identity not found');
    const passwordAvailable = /^\$2[ab]\$(0[4-9]|[12]\d|3[01])\$[./A-Za-z0-9]{53}$/.test(methods?.password_hash ?? '');
    if (!passwordAvailable && !methods?.alternative) {
      throw new HttpError(409, 'Keep at least one usable sign-in method');
    }
    const result = await db.query('DELETE FROM public.oauth_identities WHERE user_id=$1 AND provider=$2', [actor.id, provider]);
    if (!result.rowCount) throw new HttpError(404, 'Provider identity not found');
    // Sessions issued before provider unlinking are revoked, including older release sessions.
    await db.query(`UPDATE public.browser_sessions SET revoked_at=statement_timestamp()
      WHERE user_id=$1 AND revoked_at IS NULL`, [actor.id]);
  });
}

async function establish(provider, subject, registration, actor, previous) {
  return transaction(async db => {
    await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 6231))', [JSON.stringify([provider, subject])]);
    let { rows: [identity] } = await db.query(
      'SELECT user_id FROM public.oauth_identities WHERE provider=$1 AND subject=$2', [provider, subject]);
    if (actor) {
      await db.query('SELECT pg_advisory_xact_lock(2690671, $1)', [actor.id]);
      await assertSession(db, actor);
      if (identity?.user_id === actor.id) {
        identity = (await db.query('SELECT user_id FROM public.oauth_identities WHERE provider=$1 AND subject=$2',
          [provider, subject])).rows[0];
      }
      const { rows: [linked] } = await db.query(
        'SELECT subject FROM public.oauth_identities WHERE provider=$1 AND user_id=$2', [provider, actor.id]);
      if (identity && identity.user_id !== actor.id || linked && linked.subject !== subject) {
        throw new HttpError(409, 'Provider identity is already linked');
      }
      if (!identity) await db.query('INSERT INTO public.oauth_identities (provider,subject,user_id) VALUES ($1,$2,$3)',
        [provider, subject, actor.id]);
      return null;
    }
    let owner = identity?.user_id;
    if (!owner) {
      if (!registration) throw new HttpError(403, 'Account registration is disabled');
      const { rows: [user] } = await db.query(`INSERT INTO public.users (email,password_hash)
        VALUES ($1,'') RETURNING id`, ['oauth-' + randomUUID() + '@users.invalid']);
      owner = user.id;
      await db.query('INSERT INTO public.oauth_identities (provider,subject,user_id) VALUES ($1,$2,$3)',
        [provider, subject, owner]);
    }
    await db.query('SELECT pg_advisory_xact_lock(2690671, $1)', [owner]);
    if (identity && !(await db.query(`SELECT 1 FROM public.oauth_identities WHERE provider=$1
      AND subject=$2 AND user_id=$3`, [provider, subject, owner])).rowCount) {
      throw new HttpError(401, 'Provider identity is no longer linked');
    }
    if (previous) await db.query(`UPDATE public.browser_sessions SET revoked_at=statement_timestamp()
      WHERE token_digest=$1 AND revoked_at IS NULL`, [digest(previous)]);
    const value = token();
    await db.query(`INSERT INTO public.browser_sessions (token_digest,user_id,expires_at)
      VALUES ($1,$2,statement_timestamp() + $3 * interval '1 second')`, [digest(value), owner, duration]);
    // Keep at most twenty stored sessions per owner, serialized against issuance.
    await db.query(`DELETE FROM public.browser_sessions WHERE token_digest IN (
      SELECT token_digest FROM public.browser_sessions WHERE user_id=$1
      ORDER BY created_at DESC, token_digest DESC OFFSET 20)`, [owner]);
    return value;
  });
}

module.exports = { token, sessionName, attemptName, duration, cookie, readCookie, readSession, revoke,
  list, revokeOne, revokeOthers, unlink, establish };
