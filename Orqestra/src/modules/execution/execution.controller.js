const executionService = require('./execution.service');

async function triggerWorkflow(req, reply) {
  return reply.send(await executionService.triggerWorkflow(req.params.id, req.user.id));
}

async function getExecution(req, reply) {
  return reply.send(await executionService.getExecution(req.params.id, req.user.id));
}

module.exports = {
  triggerWorkflow,
  getExecution
};
