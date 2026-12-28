const workflowModel = require('./workflow.model');
const { CronExpressionParser } = require('cron-parser');
const { HttpError } = require('../../utils/httpErrors');

const {
  validateWorkflowGraph
} = require('../../engine/dag/graphValidator');
async function createWorkflow(userId, data) {

  try {
    validateWorkflowGraph(data.config);
  } catch {
    throw new HttpError(400, 'Invalid workflow graph');
  }

  let nextRunAt = null;

  if (data.trigger_type === 'cron') {
    try {
      nextRunAt = CronExpressionParser.parse(data.cron_expression).next().toDate();
    } catch {
      throw new HttpError(400, 'Invalid cron expression');
    }
  }

  return workflowModel.createWorkflow(
    userId,
    data.name,
    data.trigger_type,
    data.config,
    data.cron_expression || null,
    nextRunAt
  );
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
  getWorkflows,
  getWorkflow,
  removeWorkflow
};
