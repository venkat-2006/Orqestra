const assert = require('node:assert/strict');
const { test } = require('node:test');
const { readIdempotencyKey, describeManualRequest } = require('../src/modules/execution/manualIdempotency');

test('idempotency keys are optional single opaque ASCII tokens and keyed triggers have no input', () => {
  assert.equal(readIdempotencyKey(undefined, { legacy: true }), undefined);
  assert.equal(readIdempotencyKey('A-1._~'), 'A-1._~');
  assert.equal(readIdempotencyKey('x'.repeat(128), {}), 'x'.repeat(128));
  for (const invalid of ['', 'x'.repeat(129), 'x y', 'x,y', 'é', 'x\n', ['x', 'y']]) {
    assert.throws(() => readIdempotencyKey(invalid), { statusCode: 400 });
  }
  for (const invalid of [null, [], '', false, 1, { input: 'unsupported' }]) {
    assert.throws(() => readIdempotencyKey('x', invalid), { statusCode: 400 });
  }
});

test('request fingerprints are stable for the operation and workflow and independent of the opaque key', () => {
  const first = describeManualRequest(1, 'Key');
  const differentKey = describeManualRequest(1, 'key');
  assert.equal(first.keyDigest.length, 32);
  assert.equal(first.fingerprint.length, 32);
  assert.deepEqual(first, describeManualRequest(1, 'Key'));
  assert.deepEqual(first.fingerprint, differentKey.fingerprint);
  assert.notDeepEqual(first.keyDigest, differentKey.keyDigest);
  assert.notDeepEqual(first.fingerprint, describeManualRequest(2, 'Key').fingerprint);
});
