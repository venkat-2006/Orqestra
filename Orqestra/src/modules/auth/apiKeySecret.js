const { createHash, randomBytes, randomUUID, timingSafeEqual } = require('node:crypto');

const prefix = 'oqk_';
const keyFormat = /^oqk_([a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12})\.[A-Za-z0-9_-]{43}$/;
const keyId = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const digest = value => createHash('sha256').update(value).digest();

function issueKey() {
  const id = randomUUID();
  const plaintext = prefix + id + '.' + randomBytes(32).toString('base64url');
  return { id, plaintext, digest: digest(plaintext) };
}

function parseKey(value) {
  return typeof value === 'string' && value.length === 84 ? keyFormat.exec(value)?.[1] : undefined;
}

function matchesKey(value, stored) {
  return timingSafeEqual(digest(value), stored);
}

module.exports = { prefix, keyId, issueKey, parseKey, matchesKey };
