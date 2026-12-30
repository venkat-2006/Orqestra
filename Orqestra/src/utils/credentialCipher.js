const { createCipheriv, createDecipheriv, randomBytes } = require('node:crypto');
const keyId = /^[a-z][a-z0-9_-]{0,31}$/;

function readCredentialKey(env = process.env) {
  const value = env.CREDENTIAL_ENCRYPTION_KEY;
  if (value === undefined) return null;
  if (!/^[a-f0-9]{64}$/.test(value)) throw new Error('CREDENTIAL_ENCRYPTION_KEY must be 32 bytes of lowercase hex');
  return Buffer.from(value, 'hex');
}

function seal(key, context, value) {
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, nonce);
  cipher.setAAD(Buffer.from(context));
  const ciphertext = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return Buffer.concat([Buffer.from([1]), nonce, cipher.getAuthTag(), ciphertext]);
}

function unseal(key, context, sealed) {
  if (sealed.length < 30 || sealed[0] !== 1) throw new Error('Unsupported credential format');
  const cipher = createDecipheriv('aes-256-gcm', key, sealed.subarray(1, 13));
  cipher.setAAD(Buffer.from(context));
  cipher.setAuthTag(sealed.subarray(13, 29));
  return Buffer.concat([cipher.update(sealed.subarray(29)), cipher.final()]).toString('utf8');
}

function readKeyring(env = process.env) {
  const legacy = readCredentialKey(env);
  const id = env.CREDENTIAL_ACTIVE_KEY_ID;
  const list = env.CREDENTIAL_KEYRING;
  if (id === undefined && list === undefined) return legacy ? { legacy } : null;
  if (!id || !keyId.test(id) || !list) throw new Error('A valid active credential key and keyring are required');
  const keys = new Map();
  for (const entry of list.split(',')) {
    const match = /^([a-z][a-z0-9_-]{0,31}):([a-f0-9]{64})$/.exec(entry);
    if (!match || keys.has(match[1]) || keys.size >= 8) throw new Error('Invalid credential keyring');
    keys.set(match[1], Buffer.from(match[2], 'hex'));
  }
  if (!keys.has(id)) throw new Error('Active credential key is missing from keyring');
  return { id, keys, legacy };
}

const headerFor = id => Buffer.from([2, id.length, ...Buffer.from(id)]);
const aad = (context, id) => JSON.stringify([context, id]);

function sealFor(ring, context, value) {
  if (!ring.id) return seal(ring.legacy, context, value);
  const envelope = seal(ring.keys.get(ring.id), aad(context, ring.id), value);
  return Buffer.concat([headerFor(ring.id), envelope.subarray(1)]);
}

function unsealFor(ring, context, encrypted) {
  if (encrypted[0] === 1 && ring.legacy) return unseal(ring.legacy, context, encrypted);
  const length = encrypted[1];
  if (encrypted[0] !== 2 || length < 1 || length > 32 || encrypted.length < 31 + length) {
    throw new Error('Unsupported credential format');
  }
  const id = encrypted.subarray(2, 2 + length).toString('utf8');
  if (!keyId.test(id)) throw new Error('Unsupported credential key identifier');
  const key = ring.keys?.get(id);
  if (!key) throw new Error('Credential key unavailable');
  return unseal(key, aad(context, id), Buffer.concat([Buffer.from([1]), encrypted.subarray(2 + length)]));
}

module.exports = { readCredentialKey, seal, unseal, readKeyring, sealFor, unsealFor, headerFor };
