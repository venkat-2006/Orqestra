const executionService = require('./execution.service');
const { readIdempotencyKey } = require('./manualIdempotency');
const { readTriggerInputs } = require('../workflow/workflowInputs');

async function triggerWorkflow(req, reply, admit) {
  const key = readIdempotencyKey(req.headers['idempotency-key']);
  const inputs = readTriggerInputs(req.body, key !== undefined);
  return reply.code(202).send(await executionService.triggerWorkflow(req.params.id, req.user.id, key, admit, inputs));
}

async function getExecution(req, reply) {
  return reply.send(await executionService.getExecution(req.params.id, req.user.id, req.apiKey?.workflowId));
}

module.exports = {
  triggerWorkflow,
  getExecution
};
