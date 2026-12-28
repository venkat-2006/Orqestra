const authService = require('./auth.service');

async function signup(req, reply) {
  const { email, password } = req.body;
  return reply.send(await authService.signup(email, password));
}

async function login(req, reply) {
  const { email, password } = req.body;
  return reply.send(await authService.login(email, password));
}

module.exports = { signup, login };
