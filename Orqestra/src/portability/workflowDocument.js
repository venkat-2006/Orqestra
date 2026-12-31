const YAML = require('yaml');
const { HttpError } = require('../utils/httpErrors');
const { validateDefinition } = require('../modules/workflow/workflowDefinition');
const { canonical } = require('../modules/workflow/workflowRevision');

const VERSION = 'orqestra/v1';
const MAX_BYTES = 256 * 1024;
const fields = ['name', 'trigger_type', 'cron_expression', 'schedule_enabled', 'config'];

function parseWorkflow(text, format) {
  if (typeof text !== 'string' || Buffer.byteLength(text) > MAX_BYTES) {
    throw new HttpError(400, 'Workflow document must be 256 KiB or smaller');
  }
  if (!['json', 'yaml'].includes(format)) throw new HttpError(400, 'Expected JSON or YAML');
  let document;
  try {
    const parsed = YAML.parseDocument(text, { schema: format === 'json' ? 'json' : 'core', uniqueKeys: true });
    if (format === 'json') JSON.parse(text);
    if (parsed.errors.length || parsed.warnings.length) throw new Error();
    document = parsed.toJS({ maxAliasCount: 0 });
  } catch {
    throw new HttpError(400, 'Invalid workflow document syntax');
  }
  if (!document || document.apiVersion !== VERSION || document.kind !== 'Workflow' ||
      !document.spec || Array.isArray(document.spec) || typeof document.spec !== 'object' ||
      Object.keys(document).some(key => !['apiVersion', 'kind', 'spec'].includes(key)) ||
      Object.keys(document.spec).some(key => !fields.includes(key))) {
    throw new HttpError(400, 'Expected an orqestra/v1 Workflow document with a valid spec');
  }
  validateDefinition(document.spec);
  return document.spec;
}

function serializeWorkflow(workflow, format) {
  const spec = { name: workflow.name, trigger_type: workflow.trigger_type, config: JSON.parse(canonical(workflow.config)) };
  if (workflow.trigger_type === 'cron') {
    spec.cron_expression = workflow.cron_expression;
    spec.schedule_enabled = Boolean(workflow.next_run_at);
  }
  const document = { apiVersion: VERSION, kind: 'Workflow', spec };
  return format === 'yaml' ? YAML.stringify(document, { aliasDuplicateObjects: false }) :
    JSON.stringify(document, null, 2) + '\n';
}

function comparableSpec(spec) {
  const { name, triggerType, cronExpression, nextRunAt, config } = validateDefinition(spec);
  return { name, trigger_type: triggerType, cron_expression: cronExpression, schedule_enabled: Boolean(nextRunAt), config };
}

function compareWorkflows(before, after) {
  const [previous, desired] = [before, after].map(comparableSpec);
  const withoutSteps = ({ config: { steps, ...settings }, ...workflow }) => ({ ...workflow, config: settings });
  const [left, right] = [previous, desired].map(spec => new Map(spec.config.steps.map(step => [step.id, step])));
  const settings_changed = canonical(withoutSteps(previous)) !== canonical(withoutSteps(desired));
  const order_changed = canonical([...left.keys()]) !== canonical([...right.keys()]);
  return {
    equivalent: canonical(previous) === canonical(desired),
    settings_changed, order_changed,
    added: [...right.keys()].filter(id => !left.has(id)),
    removed: [...left.keys()].filter(id => !right.has(id)),
    changed: [...left.keys()].filter(id => right.has(id) && canonical(left.get(id)) !== canonical(right.get(id)))
  };
}

module.exports = { parseWorkflow, serializeWorkflow, compareWorkflows };
