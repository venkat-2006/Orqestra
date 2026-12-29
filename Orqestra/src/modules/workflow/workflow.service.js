const workflowModel = require('./workflow.model');
const { HttpError } = require('../../utils/httpErrors');
const { validateDefinition } = require('./workflowDefinition');

function createWorkflow(userId, data) {
  const { name, triggerType, config, cronExpression, nextRunAt } = validateDefinition(data);
  return workflowModel.createWorkflow(userId, name, triggerType, config, cronExpression, nextRunAt);
}

async function updateWorkflow(id, userId, data) {
  const workflow = await workflowModel.updateWorkflow(id, userId, validateDefinition(data));
  if (!workflow) throw new HttpError(404, 'Workflow not found');
  return workflow;
}

async function getWorkflows(userId) {
  return workflowModel.getWorkflowsByUser(userId);
}

async function getWorkflow(id, userId) {
  const workflow = await workflowModel.getWorkflowById(id, userId);

  if (!workflow) {
    throw new HttpError(404, 'Workflow not found');
  }

  return workflow;
}

async function removeWorkflow(id, userId) {
  const { workflow, blocked } = await workflowModel.deleteWorkflow(id, userId);

  if (blocked) {
    throw new HttpError(409, 'Workflow has unfinished executions');
  }

  if (!workflow) {
    throw new HttpError(404, 'Workflow not found');
  }

  return workflow;
}

module.exports = {
  createWorkflow,
  updateWorkflow,
  getWorkflows,
  getWorkflow,
  removeWorkflow
};
