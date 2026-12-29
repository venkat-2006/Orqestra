const registry = require('./actionRegistry');

async function executeWorkflow(workflowConfig) {
  const results = [];

  for (const step of workflowConfig.steps) {
    const handler = registry.getAction(step.type);

    if (!handler) {
      throw new Error(`Unknown action type: ${step.type}`);
    }

    const output = await handler(step);

    results.push({
      step_id: step.id,
      step_type: step.type,
      status: 'success',
      output
    });
  }

  return results;
}

module.exports = { executeWorkflow };
