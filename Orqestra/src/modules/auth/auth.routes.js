const { signup, login } = require('./auth.controller');
const { HttpError } = require('../../utils/httpErrors');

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

async function routes(fastify, { registration = true } = {}) {
  const options = { schema: credentials, preValidation: validateCredentialTypes };
  fastify.get('/settings', async () => ({ registration_enabled: registration }));
  if (registration) fastify.post('/signup', { ...options, onRequest: fastify.apiLimits.signup }, signup);
  fastify.post('/login', { ...options, onRequest: fastify.apiLimits.loginIp,
    preHandler: fastify.apiLimits.loginAccount }, login);
}

module.exports = routes;
