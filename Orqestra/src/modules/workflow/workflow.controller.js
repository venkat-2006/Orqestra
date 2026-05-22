const workflowService = require('./workflow.service');

async function createWorkflow(req, reply) {
  try {
    const workflow = await workflowService.createWorkflow(
      req.user.id,
      req.body
    );

    reply.send(workflow);
  } catch (err) {
    reply.status(400).send({ error: err.message });
  }
}

async function getWorkflows(req, reply) {
  try {
    const workflows = await workflowService.getWorkflows(req.user.id);
    reply.send(workflows);
  } catch (err) {
    reply.status(400).send({ error: err.message });
  }
}

async function getWorkflow(req, reply) {
  try {
    const workflow = await workflowService.getWorkflow(
      req.params.id,
      req.user.id
    );

    reply.send(workflow);
  } catch (err) {
    reply.status(404).send({ error: err.message });
  }
}

async function deleteWorkflow(req, reply) {
  try {
    const workflow = await workflowService.removeWorkflow(
      req.params.id,
      req.user.id
    );

    reply.send(workflow);
  } catch (err) {
    reply.status(404).send({ error: err.message });
  }
}

module.exports = {
  createWorkflow,
  getWorkflows,
  getWorkflow,
  deleteWorkflow
};