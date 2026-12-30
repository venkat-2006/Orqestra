const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes, randomUUID } = require('node:crypto');
const { withDatabase } = require('./environment');
const { runMigrations } = require('../src/config/migrations');
const { readKeyring, sealFor, unsealFor } = require('../src/utils/credentialCipher');
const { bearerContext, webhookContext } = require('../src/utils/credentialContext');
const { rotate, verify } = require('../scripts/rotate-credentials');

test('keyring rotation resumes after locks and keeps credential and webhook versions intact', () =>
  withDatabase('rotation', async (pool) => {
    await runMigrations(pool, { apply: true });
    const legacy = randomBytes(32).toString('hex');
    const next = randomBytes(32).toString('hex');
    const old = readKeyring({ CREDENTIAL_ENCRYPTION_KEY: legacy });
    const ring = readKeyring({ CREDENTIAL_ENCRYPTION_KEY: legacy, CREDENTIAL_ACTIVE_KEY_ID: 'next', CREDENTIAL_KEYRING: 'next:' + next });
    const active = readKeyring({ CREDENTIAL_ACTIVE_KEY_ID: 'next', CREDENTIAL_KEYRING: 'next:' + next });
    await pool.query("INSERT INTO users (email,password_hash) VALUES ('rotation@example.test','')");
    const id = randomUUID();
    const hook = randomUUID();
    const credential = randomBytes(25).toString('base64url');
    const signingSecret = randomBytes(25).toString('base64url');
    const origin = 'https://rotation.example.test';
    const bound = bearerContext(1, id, origin, 3);
    await pool.query(`INSERT INTO workflow_credentials (id,user_id,name,origin,version,ciphertext)
      VALUES ($1,1,'fixture',$2,3,$3)`, [id, origin, sealFor(old, bound, credential)]);
    const webhookBound = webhookContext(1, 17);
    await pool.query(`INSERT INTO workflow_webhooks (id,user_id,workflow_id,version,secret_ciphertext)
      VALUES ($1,1,17,4,$2)`, [hook, sealFor(old, webhookBound, signingSecret)]);
    await assert.rejects(verify(pool, ring), /Unsupported credential format/);
    const locked = await pool.connect();
    try {
      await locked.query('BEGIN');
      await locked.query('SELECT id FROM workflow_credentials WHERE id=$1 FOR UPDATE', [id]);
      const first = await rotate(pool, ring, true, 1);
      assert.deepEqual(first, { workflow_credentials: { changed: 0, remaining: 1 }, workflow_webhooks: { changed: 1, remaining: 0 } });
    } finally {
      await locked.query('ROLLBACK');
      locked.release();
    }
    assert.equal((await rotate(pool, ring, true, 1)).workflow_credentials.changed, 1);
    assert.equal((await rotate(pool, ring, true, 1)).workflow_credentials.changed, 0);
    assert.deepEqual(await verify(pool, ring), { workflow_credentials: { verified: 1 }, workflow_webhooks: { verified: 1 } });
    const stored = (await pool.query('SELECT ciphertext,version FROM workflow_credentials')).rows[0];
    const delivery = (await pool.query('SELECT secret_ciphertext,version FROM workflow_webhooks')).rows[0];
    assert.equal(stored.version, 3);
    assert.equal(delivery.version, 4);
    assert.equal(unsealFor(active, bound, stored.ciphertext), credential);
    assert.equal(unsealFor(active, webhookBound, delivery.secret_ciphertext), signingSecret);
    assert.throws(() => unsealFor(active, bearerContext(2, id, origin, 3), stored.ciphertext));
  }));
