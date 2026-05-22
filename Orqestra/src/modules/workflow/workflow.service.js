const workflowModel = require('./workflow.model');

async function createWorkflow(userId, data) {
  return workflowModel.createWorkflow(
    userId,
    data.name,
    data.trigger_type,
    data.config
  );
}

async function getWorkflows(userId) {
  return workflowModel.getWorkflowsByUser(userId);
}

async function getWorkflow(id, userId) {
  const workflow = await workflowModel.getWorkflowById(id, userId);

  if (!workflow) {
    throw new Error('Workflow not found');
  }

  return workflow;
}

async function removeWorkflow(id, userId) {
  const workflow = await workflowModel.deleteWorkflow(id, userId);

  if (!workflow) {
    throw new Error('Workflow not found');
  }

  return workflow;
}

module.exports = {
  createWorkflow,
  getWorkflows,
  getWorkflow,
  removeWorkflow
};