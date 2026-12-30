const executionModel = require('./execution.model');
const { acceptManual } = require('./executionDispatch');
const { HttpError } = require('../../utils/httpErrors');

async function triggerWorkflow(workflowId, userId, key, admit, inputs, source) {
  const id = await acceptManual(workflowId, userId, key, admit, inputs, source).catch(error => {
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

async function getExecution(id, userId, workflowId) {
  const owned = await executionModel.getExecutionById(id, userId);
  if (!owned || (workflowId !== undefined && owned.workflow_id !== workflowId)) {
    throw new HttpError(404, 'Execution not found');
  }
  const { workflow_snapshot, execution_version, trigger_source, ...execution } = owned;
  const snapshot = Array.isArray(workflow_snapshot?.steps) ? workflow_snapshot.steps.slice(0, 100)
    .filter(step => typeof step?.id === 'string' && typeof step.type === 'string')
    .map(step => ({ id: step.id, type: step.type, depends_on: Array.isArray(step.depends_on) ?
      step.depends_on.slice(0, 100).filter(dependency => typeof dependency === 'string') : [],
    ...([1, 2].includes(workflow_snapshot.execution_features) && typeof step.when?.branch === 'string' &&
      ['then', 'else'].includes(step.when.path) && { when: { branch: step.when.branch, path: step.when.path } }) })) : null;
  execution.trigger_type = trigger_source ?? (execution.scheduled_for ? 'cron' : execution_version ? 'manual' : null);
  const steps = await executionModel.getExecutionSteps(execution.id);
  return { execution, steps, snapshot };
}

module.exports = { triggerWorkflow, getExecution };
