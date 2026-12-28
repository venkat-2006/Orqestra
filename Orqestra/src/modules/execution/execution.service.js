const executionModel = require('./execution.model');
const { acceptManual } = require('./executionDispatch');
const { HttpError } = require('../../utils/httpErrors');

async function triggerWorkflow(workflowId, userId, key, admit) {
  const id = await acceptManual(workflowId, userId, key, admit).catch(error => {
    if (key !== undefined && error.code === '55P03') {
      throw new HttpError(503, 'Manual trigger is busy. Retry with the same Idempotency-Key');
    }
    throw error;
  });
  if (id === null) throw new HttpError(404, 'Workflow not found');

  return {
    message: 'Workflow accepted',
    execution_id: id,
    status: 'pending'
  };
}

async function getExecution(id, userId) {
  const execution = await executionModel.getExecutionById(id, userId);
  if (!execution) throw new HttpError(404, 'Execution not found');
  const steps = await executionModel.getExecutionSteps(execution.id);
  return { execution, steps };
}

module.exports = { triggerWorkflow, getExecution };
