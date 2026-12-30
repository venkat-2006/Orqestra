const fp = require('fastify-plugin');
const { verifyToken } = require('../utils/jwt');
const keys = require('../modules/auth/apiKey.model');
const { prefix } = require('../modules/auth/apiKeySecret');
const { HttpError } = require('../utils/httpErrors');

const bearer = req => /^Bearer[ \t]+(\S+)$/i.exec(req.headers.authorization || '')?.[1];

async function authPlugin(fastify) {
  fastify.decorateRequest('apiKey', null);
  fastify.decorate('authenticate', async (req, reply) => {
    try {
      const token = bearer(req);
      const decoded = token && verifyToken(token);
      if (!Number.isInteger(decoded?.id) || decoded.id < 1 || decoded.id > 2147483647) {
        return reply.code(401).send({ error: 'Unauthorized' });
      }
      req.user = decoded;
    } catch {
      return reply.code(401).send({ error: 'Unauthorized' });
    }
  });
  fastify.decorate('authenticateFor', (scope, workflowParam) => async (req, reply) => {
    const token = bearer(req);
    if (!token?.startsWith(prefix)) return fastify.authenticate(req, reply);
    const key = await keys.authenticate(token);
    if (!key) throw new HttpError(401, 'Unauthorized');
    if (!key.scopes.includes(scope)) throw new HttpError(403, 'API key scope is insufficient');
    if (workflowParam && key.workflowId !== req.params.id) throw new HttpError(404, 'Workflow not found');
    req.user = { id: key.owner };
    req.apiKey = key;
  });
  fastify.decorate('recordApiKeyUse', async req => {
    if (req.apiKey) await keys.recordUse(req.apiKey.id);
  });
}

module.exports = fp(authPlugin);
