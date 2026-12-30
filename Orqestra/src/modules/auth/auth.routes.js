const { signup, login } = require('./auth.controller');
const { HttpError } = require('../../utils/httpErrors');
const sessions = require('./browserSessions');

const credentials = {
  body: {
    type: 'object',
    required: ['email', 'password'],
    properties: {
      email: { type: 'string', format: 'email', maxLength: 254 },
      password: { type: 'string', minLength: 1, maxLength: 1024 }
    }
  }
};

async function validateCredentialTypes(req) {
  if (typeof req.body?.email !== 'string' || typeof req.body?.password !== 'string') {
    throw new HttpError(400, 'Email and password must be strings');
  }
}

async function routes(fastify, { registration = true, oauth } = {}) {
  const options = { schema: credentials, preValidation: validateCredentialTypes };
  fastify.get('/settings', async () => ({ registration_enabled: registration,
    ...(oauth && { oauth_providers: Object.keys(oauth.configured) }) }));
  function passwordSession(handler) {
    return async (req, reply) => {
      if (oauth) {
        const name = sessions.sessionName(oauth.secure);
        const value = sessions.readCookie(req, name);
        if (value) {
          if (req.headers.origin !== oauth.origin) throw new HttpError(403, 'Origin verification required');
          await sessions.revoke(value);
          reply.header('Set-Cookie', sessions.cookie(name, '', oauth, 0));
        }
      }
      return handler(req, reply);
    };
  }
  if (registration) fastify.post('/signup', { ...options, onRequest: fastify.apiLimits.signup }, passwordSession(signup));
  fastify.post('/login', { ...options, onRequest: fastify.apiLimits.loginIp,
    preHandler: fastify.apiLimits.loginAccount }, passwordSession(login));
}

module.exports = routes;
