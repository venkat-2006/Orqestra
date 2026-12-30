const workflowModel = require('./workflow.model');
const { HttpError } = require('../../utils/httpErrors');
const { validateDefinition } = require('./workflowDefinition');
const { readExpectedRevision, withRevision } = require('./workflowRevision');

async function createWorkflow(userId, data) {
  const { name, triggerType, config, cronExpression, nextRunAt } = validateDefinition(data);
  return withRevision(await workflowModel.createWorkflow(userId, name, triggerType, config, cronExpression, nextRunAt));
}

async function updateWorkflow(id, userId, data, revision) {
  return withRevision(await workflowModel.updateWorkflow(id, userId, validateDefinition(data), readExpectedRevision(revision)));
}

async function restoreWorkflow(id, userId, number, revision) {
  const expected = readExpectedRevision(revision);
  if (expected === undefined) throw new HttpError(428, 'If-Workflow-Revision is required to restore a workflow');
  return withRevision(await workflowModel.updateWorkflow(id, userId, undefined, expected, number));
}

async function getWorkflows(userId) {
  return workflowModel.getWorkflowsByUser(userId);
}

async function getWorkflow(id, userId) {
  const workflow = await workflowModel.getWorkflowById(id, userId);

  if (!workflow) {
    throw new HttpError(404, 'Workflow not found');
  }

  return withRevision(workflow);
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
  restoreWorkflow,
  getWorkflows,
  getWorkflow,
  removeWorkflow
};
