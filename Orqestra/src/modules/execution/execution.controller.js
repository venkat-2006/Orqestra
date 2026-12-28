const executionService = require('./execution.service');
const { readIdempotencyKey } = require('./manualIdempotency');

async function triggerWorkflow(req, reply, admit) {
  const key = readIdempotencyKey(req.headers['idempotency-key'], req.body);
  return reply.code(202).send(await executionService.triggerWorkflow(req.params.id, req.user.id, key, admit));
}

async function getExecution(req, reply) {
  return reply.send(await executionService.getExecution(req.params.id, req.user.id));
}

module.exports = {
  triggerWorkflow,
  getExecution
};
