const workflowService = require('./workflow.service');

async function createWorkflow(req, reply) {
  return reply.send(await workflowService.createWorkflow(req.user.id, req.body));
}

async function getWorkflows(req, reply) {
  return reply.send(await workflowService.getWorkflows(req.user.id));
}

async function getWorkflow(req, reply) {
  return reply.send(await workflowService.getWorkflow(req.params.id, req.user.id));
}

async function deleteWorkflow(req, reply) {
  return reply.send(await workflowService.removeWorkflow(req.params.id, req.user.id));
}

module.exports = {
  createWorkflow,
  getWorkflows,
  getWorkflow,
  deleteWorkflow
};
