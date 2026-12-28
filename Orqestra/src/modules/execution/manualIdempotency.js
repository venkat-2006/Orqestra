const { createHash } = require('node:crypto');
const { HttpError } = require('../../utils/httpErrors');

const MANUAL_TRIGGER_OPERATION = 'execution.manual-trigger';

function readIdempotencyKey(value, body) {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || value.length < 1 || value.length > 128 || /[^a-zA-Z0-9._~-]/.test(value)) {
    throw new HttpError(400, 'Invalid Idempotency-Key');
  }
  if (body !== undefined && (body === null || Object.getPrototypeOf(body) !== Object.prototype || Object.keys(body).length)) {
    throw new HttpError(400, 'Idempotent manual triggers accept no input');
  }
  return value;
}

function describeManualRequest(workflowId, key) {
  const digest = data => createHash('sha256').update(data).digest();
  return {
    keyDigest: digest(key),
    fingerprint: digest(JSON.stringify([MANUAL_TRIGGER_OPERATION, 1, workflowId]))
  };
}

module.exports = { MANUAL_TRIGGER_OPERATION, readIdempotencyKey, describeManualRequest };
