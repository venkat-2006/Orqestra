const { createHash } = require('node:crypto');
const { HttpError } = require('../../utils/httpErrors');
const { readTriggerInputs } = require('../workflow/workflowInputs');

const MANUAL_TRIGGER_OPERATION = 'execution.manual-trigger';

function readIdempotencyKey(value, body) {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || value.length < 1 || value.length > 128 || /[^a-zA-Z0-9._~-]/.test(value)) {
    throw new HttpError(400, 'Invalid Idempotency-Key');
  }
  readTriggerInputs(body, true);
  return value;
}

function describeManualRequest(workflowId, key, inputs = {}) {
  const digest = data => createHash('sha256').update(data).digest();
  const entries = Object.keys(inputs).sort().map(name => [name, inputs[name]]);
  const identity = entries.length ? [MANUAL_TRIGGER_OPERATION, 2, workflowId, entries] : [MANUAL_TRIGGER_OPERATION, 1, workflowId];
  return {
    keyDigest: digest(key),
    fingerprint: digest(JSON.stringify(identity))
  };
}

module.exports = { MANUAL_TRIGGER_OPERATION, readIdempotencyKey, describeManualRequest };
