const fp = require('fastify-plugin');
const { verifyToken } = require('../utils/jwt');

async function authPlugin(fastify) {
  fastify.decorate('authenticate', async (req, reply) => {
    try {
      const match = /^Bearer[ \t]+(\S+)$/i.exec(req.headers.authorization || '');
      const decoded = match && verifyToken(match[1]);
      if (!Number.isInteger(decoded?.id) || decoded.id < 1 || decoded.id > 2147483647) {
        return reply.code(401).send({ error: 'Unauthorized' });
      }
      req.user = decoded;
    } catch {
      return reply.code(401).send({ error: 'Unauthorized' });
    }
  });
}

module.exports = fp(authPlugin);
