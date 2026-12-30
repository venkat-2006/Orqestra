const { createCipheriv, createDecipheriv, randomBytes } = require('node:crypto');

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

module.exports = { readCredentialKey, seal, unseal };
