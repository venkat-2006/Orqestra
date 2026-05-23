const workflowModel = require('../workflow/workflow.model');
const executionModel = require('./execution.model');
const { executeWorkflow } = require('../../engine/workflowExecutor');

async function triggerWorkflow(workflowId, userId) {
  const workflow = await workflowModel.getWorkflowById(workflowId, userId);

  if (!workflow) {
    throw new Error('Workflow not found');
  }

  const execution = await executionModel.createExecution(
    workflow.id,
    userId
  );

  try {
    const results = await executeWorkflow(workflow.config);

    for (const step of results) {
      await executionModel.createExecutionStep(execution.id, step);
    }

    await executionModel.markExecutionComplete(execution.id);

    return {
      execution_id: execution.id,
      status: 'success',
      results
    };

  } catch (err) {
    await executionModel.markExecutionFailed(execution.id);
    throw err;
  }
}

module.exports = { triggerWorkflow };