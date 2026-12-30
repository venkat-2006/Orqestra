const httpAction = require('./actions/httpAction');
const logAction = require('./actions/logAction');
const { parseHttpUrl } = require('./actions/httpPolicy');
const unstableAction = require('./actions/unstableAction');
const slowAction = require('./actions/slowAction');
const { keyId } = require('../modules/auth/apiKeySecret');
const providerRequest = require('./actions/providerRequest');

const registry = Object.create(null);
const definitions = new Map();
const actionName = /^[a-z][a-z0-9-]{0,31}$/;

function add(type, validate, execute, visible = true) {
  if (!actionName.test(type) || definitions.has(type)) throw new Error('Invalid or duplicate action type');
  definitions.set(type, { validate, visible });
  registry[type] = execute;
}

function registerLocalAction(type, { validate, execute, timeoutMs = 5000 }) {
  if (typeof validate !== 'function' || typeof execute !== 'function' ||
      !Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 30000) {
    throw new Error('Invalid local action definition');
  }
  add(type, validate, async (step, context = {}) => {
    validate(step);
    const signal = AbortSignal.timeout(timeoutMs);
    const timeoutError = new Error('Local action timed out');
    let onAbort;
    const expired = new Promise((_, reject) => {
      onAbort = () => reject(timeoutError);
      signal.addEventListener('abort', onAbort, { once: true });
    });
    try {
      const result = await Promise.race([Promise.resolve().then(() => execute(step, {
        signal, dependencyOutputs: structuredClone(context.dependencyOutputs ?? {})
      })), expired]);
      const serialized = JSON.stringify(result);
      if (serialized === undefined || Buffer.byteLength(serialized) > 1024 * 1024) {
        throw new Error('Invalid local action output');
      }
      return JSON.parse(serialized);
    } finally {
      signal.removeEventListener('abort', onAbort);
    }
  });
}

function validateAction(step) {
  const definition = definitions.get(step.type);
  if (!definition?.visible) throw new Error('Unknown action type');
  definition.validate(step);
}

add('log', step => {
  if (step.message !== undefined && (typeof step.message !== 'string' || step.message.length > 4096)) {
    throw new Error('Invalid log message');
  }
}, logAction);
add('http', step => {
  const url = parseHttpUrl(step.url);
  if (!url ||
      (step.credential !== undefined && (url.protocol !== 'https:' || !step.credential ||
        Object.keys(step.credential).length !== 2 || typeof step.credential.id !== 'string' ||
        !keyId.test(step.credential.id) || !Number.isInteger(step.credential.version) ||
        step.credential.version < 1 || step.credential.version > 2147483647)) ||
      (step.method !== undefined && (typeof step.method !== 'string' ||
        !/^(GET|HEAD|POST|PUT|PATCH|DELETE|OPTIONS)$/i.test(step.method))) ||
      (step.timeout !== undefined && (!Number.isInteger(step.timeout) || step.timeout < 1 || step.timeout > 30000))) {
    throw new Error('Invalid HTTP configuration');
  }
  providerRequest(step, url, String(step.method || 'GET').toUpperCase());
}, httpAction);
// Keep legacy snapshot execution available for the two original diagnostic actions.
add('unstable', () => {}, unstableAction, false);
add('slow', () => {}, slowAction, false);
registerLocalAction('collect', {
  validate(step) {
    if (!step.depends_on?.length) throw new Error('Collect needs at least one dependency');
  },
  execute: (_step, { dependencyOutputs }) => dependencyOutputs
});
registerLocalAction('select-fields', require('./actions/selectFields'));
registerLocalAction('rename-fields', require('./actions/renameFields'));
registerLocalAction('branch', require('./actions/branch'));
add('workflow-inputs', step => {
  if (step.depends_on?.length) throw new Error('Workflow inputs must be a root step');
}, async (_step, { acceptedInputs } = {}) => {
  if (!acceptedInputs) throw new Error('Workflow inputs are missing from the execution snapshot');
  return structuredClone(acceptedInputs);
});

Object.defineProperties(registry, {
  validateAction: { value: validateAction },
  getAction: { value: type => definitions.has(type) ? registry[type] : undefined },
  listActions: { value: () => Array.from(definitions).filter(([, entry]) => entry.visible).map(([type]) => type) }
});
require('./trustedActions')(registerLocalAction);

module.exports = registry;
