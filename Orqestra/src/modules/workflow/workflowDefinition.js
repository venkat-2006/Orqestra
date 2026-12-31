const { CronExpressionParser } = require('cron-parser');
const { HttpError } = require('../../utils/httpErrors');
const { validateWorkflowGraph } = require('../../engine/dag/graphValidator');
const { validateAction } = require('../../engine/actionRegistry');
const { validateInputs } = require('./workflowInputs');

const stepId = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;

function validateEditorLayout(layout, steps) {
  if (layout === undefined) return;
  if (!Array.isArray(layout) || layout.length > steps.length) throw new HttpError(400, 'Invalid workflow layout');
  const available = new Set(steps.map(step => step.id));
  for (const point of layout) {
    if (!point || Object.keys(point).length !== 3 || !available.delete(point.id) ||
        ![point.x, point.y].every(value => Number.isFinite(value) && Math.abs(value) <= 50000)) {
      throw new HttpError(400, 'Invalid workflow layout');
    }
  }
}

function validateDefinition(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new HttpError(400, 'Expected a workflow definition');
  }
  if (Buffer.byteLength(JSON.stringify(value)) > 256 * 1024) {
    throw new HttpError(413, 'Workflow definition exceeds 256 KiB');
  }
  const { name, trigger_type, cron_expression, schedule_enabled, config } = value;
  if (typeof name !== 'string' || !name.trim() || name.length > 120) {
    throw new HttpError(400, 'Workflow name must contain 1 to 120 characters');
  }
  if (!['manual', 'webhook', 'cron'].includes(trigger_type)) {
    throw new HttpError(400, 'Unsupported workflow trigger');
  }
  if (schedule_enabled !== undefined && (typeof schedule_enabled !== 'boolean' || trigger_type !== 'cron')) {
    throw new HttpError(400, 'Schedule status can only be set for cron workflows');
  }
  const steps = config?.steps;
  if (!Array.isArray(steps) || steps.length > 100) throw new HttpError(400, 'Expected at most 100 workflow steps');
  steps.forEach((step, index) => {
    if (!step || typeof step.id !== 'string' || !stepId.test(step.id)) {
      throw new HttpError(400, 'Invalid step ID at position ' + (index + 1));
    }
    if (step.depends_on !== undefined && (!Array.isArray(step.depends_on) ||
      step.depends_on.length > 100 || !step.depends_on.every(id => typeof id === 'string' && stepId.test(id)) ||
      new Set(step.depends_on).size !== step.depends_on.length)) {
      throw new HttpError(400, 'Invalid dependencies for step ' + step.id);
    }
    try {
      validateAction(step);
    } catch {
      throw new HttpError(400, 'Invalid action configuration for step ' + step.id);
    }
  });
  try {
    validateWorkflowGraph(config);
  } catch (error) {
    throw new HttpError(400, 'Invalid workflow graph: ' + error.message);
  }
  validateEditorLayout(config.editor_layout, steps);
  if (Object.hasOwn(config, 'accepted_inputs') || Object.hasOwn(config, 'execution_features')) {
    throw new HttpError(400, 'Execution metadata is assigned by the execution service');
  }
  validateInputs(config.inputs, trigger_type, steps);
  let nextRunAt = null;
  let nextScheduledAt = null;
  let cronExpression = null;
  if (trigger_type === 'cron') {
    try {
      if (typeof cron_expression !== 'string' || cron_expression.length > 128) throw new Error();
      cronExpression = cron_expression.trim();
      nextScheduledAt = CronExpressionParser.parse(cronExpression).next().toDate();
      if (schedule_enabled !== false) nextRunAt = nextScheduledAt;
    } catch {
      throw new HttpError(400, 'Invalid cron expression');
    }
  }
  return { name: name.trim(), triggerType: trigger_type, config, cronExpression, nextRunAt, nextScheduledAt };
}

module.exports = { validateDefinition };
