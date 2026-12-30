const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { issueKey, parseKey, matchesKey } = require('../src/modules/auth/apiKeySecret');
const { readCredentialKey, seal, unseal } = require('../src/utils/credentialCipher');
const { signature, validEnvelope, verifySignature } = require('../src/modules/workflow/webhookSignature');
const branch = require('../src/engine/actions/branch');

test('developer keys have random digests and reject malformed selectors', () => {
  const first = issueKey();
  const second = issueKey();
  assert.equal(parseKey(first.plaintext), first.id);
  assert.equal(matchesKey(first.plaintext, first.digest), true);
  assert.equal(matchesKey(second.plaintext, first.digest), false);
  assert.equal(parseKey(first.plaintext + '\n'), undefined);
  assert.equal(parseKey(first.plaintext + ',' + second.plaintext), undefined);
});

test('credential envelopes authenticate version, ciphertext, and owner context', () => {
  const key = randomBytes(32);
  const secret = randomBytes(32).toString('base64url');
  assert.equal(readCredentialKey({}), null);
  assert.throws(() => readCredentialKey({ CREDENTIAL_ENCRYPTION_KEY: 'invalid' }));
  const first = seal(key, 'owner:1', secret);
  assert.notDeepEqual(first, seal(key, 'owner:1', secret));
  assert.ok(!first.includes(Buffer.from(secret)));
  assert.equal(unseal(key, 'owner:1', first), secret);
  assert.throws(() => unseal(key, 'owner:2', first));
  first[first.length - 1] ^= 1;
  assert.throws(() => unseal(key, 'owner:1', first));
});

test('webhook signing covers exact bytes, delivery identity and timestamp', () => {
  const secret = randomBytes(32).toString('base64url');
  const timestamp = '1780000000';
  const body = Buffer.from('{"inputs":{}}');
  const signed = 'v1=' + signature(secret, timestamp, 'delivery-a', body).toString('hex');
  assert.equal(validEnvelope(timestamp, 'delivery-a', signed, 1780000300000), true);
  assert.equal(validEnvelope(timestamp, 'delivery-a', signed, 1780000301000), false);
  assert.equal(verifySignature(secret, timestamp, 'delivery-a', signed, body), true);
  assert.equal(verifySignature(secret, timestamp, 'delivery-b', signed, body), false);
  assert.equal(verifySignature(secret, timestamp, 'delivery-a', signed, Buffer.from('{}')), false);
});

test('branch predicates use explicit types and a missing property differs from null', () => {
  const decide = (operator, source, value) => {
    const condition = { field: 'x', operator, ...(value !== undefined && { value }) };
    const step = { condition, depends_on: ['source'] };
    branch.validate(step);
    return branch.execute(step, { dependencyOutputs: { source } }).selected;
  };
  assert.equal(decide('is-null', { x: null }), 'then');
  assert.equal(decide('is-null', {}), 'else');
  assert.equal(decide('equals', { x: '3' }, 3), 'else');
  assert.equal(decide('greater-than', { x: 9 }, 3), 'then');
  assert.equal(decide('contains', { x: [false, 3] }, false), 'then');
  assert.equal(decide('exists', Object.create({ x: true })), 'else');
  const skipped = { status: 'skipped', output: branch.branchSkip };
  const success = { status: 'success' };
  const ready = (join, right) => branch.readiness({ depends_on: ['a', 'b'], join },
    new Map([['a', skipped], ['b', right]]));
  assert.equal(ready(undefined, success), 'unselected');
  assert.equal(ready('any-selected', success), 'ready');
  assert.equal(ready('any-selected', { status: 'uncertain' }), 'failed');
  assert.equal(ready('any-selected', { status: 'running' }), 'waiting');
});
