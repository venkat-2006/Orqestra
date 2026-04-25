const { signup, login } = require('./auth.controller');

async function routes(fastify) {
  fastify.post('/signup', signup);
  fastify.post('/login', login);
}

module.exports = routes;