const fp = require('fastify-plugin');
const jwt = require('jsonwebtoken');
const { JWT_SECRET } = require('../config/env');

async function authPlugin(fastify) {
  fastify.decorate("authenticate", async (req, reply) => {
    try {
      const token = req.headers.authorization?.split(' ')[1];
      if (!token) throw new Error();

      const decoded = jwt.verify(token, JWT_SECRET);
      req.user = decoded;
    } catch {
      reply.status(401).send({ error: "Unauthorized" });
    }
  });
}

module.exports = fp(authPlugin);