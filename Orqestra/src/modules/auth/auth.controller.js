const authService = require('./auth.service');

async function signup(req, reply) {
  try {
    const { email, password } = req.body;
    const result = await authService.signup(email, password);
    reply.send(result);
  } catch (err) {
    reply.status(400).send({ error: err.message });
  }
}

async function login(req, reply) {
  try {
    const { email, password } = req.body;
    const result = await authService.login(email, password);
    reply.send(result);
  } catch (err) {
    reply.status(400).send({ error: err.message });
  }
}

module.exports = { signup, login };