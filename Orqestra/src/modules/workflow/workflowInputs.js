const { HttpError } = require('../../utils/httpErrors');

const inputName = /^[a-z][a-z0-9_]{0,31}$/;
const isRecord = value => value !== null && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype;
const nameAllowed = value => typeof value === 'string' && inputName.test(value) && !Object.hasOwn(Object.prototype, value);

function inputType(value) {
  if (typeof value === 'string' && value.length <= 1024) return 'string';
  if (Number.isSafeInteger(value)) return 'integer';
  if (typeof value === 'boolean') return 'boolean';
  return null;
}

function validateInputs(fields, trigger, steps) {
  const readers = steps.filter(step => step.type === 'workflow-inputs');
  if (fields === undefined && !readers.length) return;
  if (trigger !== 'manual' || !Array.isArray(fields) || fields.length < 1 || fields.length > 16) {
    throw new HttpError(400, 'Define 1 to 16 inputs on a manual workflow');
  }
  if (readers.length !== 1 || readers[0].depends_on?.length) {
    throw new HttpError(400, 'Workflow inputs need exactly one workflow-inputs step with no dependencies');
  }
  const names = new Set();
  for (const field of fields) {
    if (!isRecord(field) || !Object.keys(field).every(key => ['name', 'description', 'type', 'required', 'default'].includes(key)) ||
        !nameAllowed(field.name) || names.has(field.name) || !['string', 'integer', 'boolean'].includes(field.type) ||
        (Object.hasOwn(field, 'description') && (typeof field.description !== 'string' || field.description.length > 180)) ||
        (Object.hasOwn(field, 'required') && typeof field.required !== 'boolean') ||
        (Object.hasOwn(field, 'default') && inputType(field.default) !== field.type)) {
      throw new HttpError(400, 'Invalid or duplicate workflow input declaration');
    }
    names.add(field.name);
  }
}

function readTriggerInputs(body, strict) {
  if (body === undefined || (!strict && !Object.hasOwn(body ?? {}, 'inputs'))) return {};
  if (!isRecord(body) || Object.keys(body).some(key => key !== 'inputs')) throw new HttpError(400, 'Invalid manual trigger body');
  if (!Object.hasOwn(body, 'inputs')) return {};
  const inputs = body.inputs;
  if (!isRecord(inputs) || Object.keys(inputs).length > 16 ||
      !Object.entries(inputs).every(([name, value]) => nameAllowed(name) && inputType(value))) {
    throw new HttpError(400, 'Expected up to 16 named scalar workflow inputs');
  }
  return inputs;
}

function resolveInputs(definition, trigger, supplied) {
  const fields = definition?.inputs;
  const usesInputs = Array.isArray(definition?.steps) && definition.steps.some(step => step?.type === 'workflow-inputs');
  if (!usesInputs) {
    if (Object.keys(supplied).length) throw new HttpError(400, 'Workflow does not declare inputs');
    return undefined;
  }
  validateInputs(fields, trigger, definition.steps);
  const names = new Map(fields.map(field => [field.name, field]));
  if (Object.keys(supplied).some(name => !names.has(name))) throw new HttpError(400, 'Unknown workflow input');
  const result = {};
  for (const field of fields) {
    if (Object.hasOwn(supplied, field.name)) {
      if (inputType(supplied[field.name]) !== field.type) throw new HttpError(400, 'Invalid workflow input type for ' + field.name);
      result[field.name] = supplied[field.name];
    } else if (Object.hasOwn(field, 'default')) result[field.name] = field.default;
    else if (field.required) throw new HttpError(400, 'Missing required workflow input ' + field.name);
  }
  return result;
}

module.exports = { validateInputs, readTriggerInputs, resolveInputs };
