const workflowModel = require('./workflow.model');
const { CronExpressionParser } = require('cron-parser');

const {
  validateWorkflowGraph
} = require('../../engine/dag/graphValidator');
async function createWorkflow(userId, data) {

  validateWorkflowGraph(data.config);

  let nextRunAt = null;

  if (data.trigger_type === 'cron') {

    const interval =
      CronExpressionParser.parse(
        data.cron_expression
      );

    nextRunAt =
      interval.next().toDate();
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