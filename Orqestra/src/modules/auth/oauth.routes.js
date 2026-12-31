const { authorizationUrl, exchange, digest, same, tokenPattern } = require('./oauthProvider');
const sessions = require('./browserSessions');
const { findUserByEmail } = require('../user/user.model');
const { comparePassword } = require('../../utils/hash');
const { HttpError } = require('../../utils/httpErrors');
const { redisPrefix } = require('../../queue/redisConfig');
const logger = require('../../observability/logger');
const { keyId } = require('./apiKeySecret');

async function routes(app, { config, redis, registration, fetcher }) {
  if (!config) return;
  const { loginIp, user } = app.apiLimits;
  const stateCookie = sessions.attemptName(config.secure);
  const sessionCookie = sessions.sessionName(config.secure);
  const slot = state => 'orqestra:oauth:v1:' + redisPrefix() + ':' + digest(state).toString('hex');
  const missing = () => new HttpError(404, 'OAuth provider is unavailable');
  const invalid = () => new HttpError(401, 'OAuth authorization could not be verified');
  const readProvider = req => {
    const provider = req.params.provider;
    if (!Object.hasOwn(config.configured, provider)) throw missing();
    return provider;
  };
  function requireOrigin(req) {
    if (req.headers.origin !== config.origin) throw new HttpError(403, 'Origin verification required');
  }
  async function begin(req, reply, actor) {
    const provider = readProvider(req);
    const state = sessions.token();
    const binding = sessions.token();
    const attempt = { state, provider, binding, verifier: sessions.token(), nonce: sessions.token(), actor };
    try {
      await redis.set(slot(state), JSON.stringify({ ...attempt, binding: digest(binding).toString('hex') }), 'EX', 300);
    } catch {
      throw new HttpError(503, 'OAuth sign-in is temporarily unavailable');
    }
    reply.header('Set-Cookie', sessions.cookie(stateCookie, binding, config, 300));
    return authorizationUrl(provider, config, attempt);
  }

  app.get('/oauth/:provider/start', { preHandler: loginIp }, async (req, reply) =>
    reply.redirect(await begin(req, reply, null)));
  async function confirmAccountChange(req) {
    requireOrigin(req);
    const actor = { id: req.user.id };
    if (req.browserSession) {
      if (Date.now() - req.browserSession.signed_in_at.getTime() > 300000) {
        throw new HttpError(403, 'Sign in again before changing an identity');
      }
      actor.session = digest(req.browserSession.value).toString('hex');
    } else {
      if (typeof req.body?.password !== 'string' || Buffer.byteLength(req.body.password, 'utf8') > 72 ||
          typeof req.user.email !== 'string') throw new HttpError(403, 'Confirm your current password');
      const saved = await findUserByEmail(req.user.email);
      if (saved?.id !== actor.id || !await comparePassword(req.body.password, saved.password_hash)) {
        throw new HttpError(403, 'Password confirmation failed');
      }
    }
    return actor;
  }
  app.post('/oauth/:provider/link', { preHandler: [loginIp, app.authenticate, user] }, async (req, reply) => {
    readProvider(req);
    return { authorization_url: await begin(req, reply, await confirmAccountChange(req)) };
  });
  app.get('/oauth/:provider/callback', { preHandler: loginIp }, async (req, reply) => {
    const provider = readProvider(req);
    try {
      const { state, code } = req.query;
      const binding = sessions.readCookie(req, stateCookie);
      if (!binding || typeof state !== 'string' || !tokenPattern.test(state)) throw invalid();
      const stored = await redis.get(slot(state));
      const attempt = stored && JSON.parse(stored);
      if (!attempt || attempt.provider !== provider || !same(attempt.binding, digest(binding).toString('hex'))) throw invalid();
      if (await redis.getdel(slot(state)) !== stored) throw invalid();
      const headers = [sessions.cookie(stateCookie, '', config, 0)];
      reply.header('Set-Cookie', headers);
      if (typeof code !== 'string' || !/^[!-~]{1,2048}$/.test(code) || req.query.error !== undefined) throw invalid();
      const previous = sessions.readCookie(req, sessionCookie);
      if (attempt.actor?.session && (!previous || !same(attempt.actor.session, digest(previous).toString('hex')) ||
          (await sessions.readSession(previous))?.id !== attempt.actor.id)) throw invalid();
      const subject = await exchange(provider, config, attempt, code, fetcher);
      const value = await sessions.establish(provider, subject, registration, attempt.actor, previous);
      if (value) headers.push(sessions.cookie(sessionCookie, value, config, sessions.duration));
      reply.header('Set-Cookie', headers);
      logger.info({ provider, event: attempt.actor ? 'link' : 'sign-in' }, 'OAuth authorization accepted');
      return reply.redirect(attempt.actor ? '/dashboard/#settings' : '/dashboard/');
    } catch {
      logger.warn({ provider }, 'OAuth authorization rejected');
      return reply.redirect('/dashboard/?signin=unavailable');
    }
  });
  app.get('/session', async (req, reply) => {
    const value = sessions.readCookie(req, sessionCookie);
    const row = value && await sessions.readSession(value);
    if (!row) return reply.code(401).send({ error: 'Unauthorized' });
    const { id, email, created_at } = row;
    return { user: { id, email, created_at }, session: 'cookie' };
  });
  app.delete('/session', async (req, reply) => {
    requireOrigin(req);
    await sessions.revoke(sessions.readCookie(req, sessionCookie));
    return reply.header('Set-Cookie', sessions.cookie(sessionCookie, '', config, 0)).code(204).send();
  });
  app.get('/identities', { preHandler: [app.authenticate, user] }, async req => {
    const { rows } = await require('../../config/db').query(`SELECT provider,created_at FROM public.oauth_identities
      WHERE user_id=$1 ORDER BY provider`, [req.user.id]);
    return { identities: rows };
  });
  app.delete('/identities/:provider', { preHandler: [loginIp, app.authenticate, user] }, async (req, reply) => {
    const provider = req.params.provider;
    if (!['github','google'].includes(provider)) throw missing();
    await sessions.unlink(await confirmAccountChange(req), provider, Object.keys(config.configured));
    logger.info({ provider }, 'OAuth identity unlinked');
    return reply.header('Set-Cookie', sessions.cookie(sessionCookie, '', config, 0)).code(204).send();
  });
  app.get('/sessions', { preHandler: [app.authenticate, user] },
    async req => ({ sessions: await sessions.list(req.user.id, req.browserSession?.value) }));
  app.delete('/sessions/:id', { preHandler: [app.authenticate, user],
    schema: { params: { type: 'object', required: ['id'], properties: { id: { type: 'string', pattern: keyId.source } } } }
  }, async (req, reply) => {
    requireOrigin(req);
    if (await sessions.revokeOne(req.user.id, req.params.id, req.browserSession?.value)) {
      reply.header('Set-Cookie', sessions.cookie(sessionCookie, '', config, 0));
    }
    return reply.code(204).send();
  });
  app.post('/sessions/revoke-others', { preHandler: [app.authenticate, user] }, async req => {
    requireOrigin(req);
    if (!req.browserSession) throw new HttpError(403, 'A browser session is required');
    return { revoked: await sessions.revokeOthers(req.user.id, req.browserSession.value) };
  });
}

module.exports = routes;
