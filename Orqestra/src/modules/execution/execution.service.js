const workflowModel = require('../workflow/workflow.model');
const executionModel = require('./execution.model');
const executionQueue = require('../../queue/executionQueue');
const { HttpError } = require('../../utils/httpErrors');

/**
 * Triggers a workflow:
 * 1. Validates workflow exists and belongs to user
 * 2. Creates an execution record
 * 3. Sets it to 'queued'
 * 4. Pushes a job to the queue
 *
 * FIX: If the queue.add() call fails, we now mark the execution as 'failed'
 * so it doesn't get stuck in 'queued' forever.
 */
async function triggerWorkflow(workflowId, userId) {
  const workflow = await workflowModel.getWorkflowById(workflowId, userId);

  if (!workflow) {
    throw new HttpError(404, 'Workflow not found');
  }

  const execution = await executionModel.createExecution(workflow.id, userId);

  await executionModel.markExecutionQueued(execution.id);

  try {
    await executionQueue.add(
  'execute-workflow',
  {
    executionId: execution.id,
    workflowId: workflow.id,
    userId
  },
  {
    attempts: 5,

    backoff: {
      type: 'exponential',
      delay: 1000
    }
  }
);
  } catch {
    // FIX: If enqueueing fails, mark the execution as failed immediately
    // so it doesn't sit in 'queued' with no worker ever picking it up
    await executionModel.markExecutionFailed(execution.id);
    throw new HttpError(503, 'Failed to queue workflow execution');
  }

  return {
    message: 'Workflow queued',
    execution_id: execution.id,
    status: 'queued',
  };
}

/**
 * Fetches an execution and all its steps by ID.
 * Scoped to the requesting user for security.
 */
async function getExecution(id, userId) {
  const execution = await executionModel.getExecutionById(id, userId);

  if (!execution) {
    throw new HttpError(404, 'Execution not found');
  }

  const steps = await executionModel.getExecutionSteps(execution.id);

  return {
    execution,
    steps,
  };
}

module.exports = {
  triggerWorkflow,
  getExecution,
};
