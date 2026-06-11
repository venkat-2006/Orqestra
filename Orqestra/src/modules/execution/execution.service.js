const workflowModel =
  require('../workflow/workflow.model');

const executionModel =
  require('./execution.model');

const executionQueue =
  require('../../queue/executionQueue');

async function triggerWorkflow(
  workflowId,
  userId
) {

  const workflow =
    await workflowModel.getWorkflowById(
      workflowId,
      userId
    );

  if (!workflow) {
    throw new Error(
      'Workflow not found'
    );
  }

  const execution =
    await executionModel.createExecution(
      workflow.id,
      userId
    );

  await executionModel.markExecutionQueued(
    execution.id
  );

  await executionQueue.add(
    'execute-workflow',
    {
      executionId: execution.id,
      workflowId: workflow.id,
      userId
    }
  );

  return {
    message: 'Workflow queued',
    execution_id: execution.id,
    status: 'queued'
  };
}

async function getExecution(
  id,
  userId
) {

  const execution =
    await executionModel.getExecutionById(
      id,
      userId
    );

  if (!execution) {
    throw new Error(
      'Execution not found'
    );
  }

  const steps =
    await executionModel.getExecutionSteps(
      execution.id
    );

  return {
    execution,
    steps
  };
}

module.exports = {
  triggerWorkflow,
  getExecution
};