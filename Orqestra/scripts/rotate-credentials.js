const { Pool } = require('pg');
const { readKeyring, sealFor, unsealFor, headerFor } = require('../src/utils/credentialCipher');
const { webhookContext, bearerContext } = require('../src/utils/credentialContext');
const { getDatabaseUrl } = require('../src/config/env');

const resources = [
  { table: 'workflow_credentials', column: 'ciphertext', fields: 'user_id, origin, version',
    context: row => bearerContext(row.user_id, row.id, row.origin, row.version) },
  { table: 'workflow_webhooks', column: 'secret_ciphertext', fields: 'user_id, workflow_id',
    context: row => webhookContext(row.user_id, row.workflow_id) }
];

async function rotate(pool, ring, apply, limit) {
  const target = headerFor(ring.id);
  const client = await pool.connect();
  try {
    await client.query(apply ? 'BEGIN' : 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const progress = {};
    for (const { table, column, fields, context } of resources) {
      const pending = `substring(${column} from 1 for octet_length($1::bytea)) <> $1`;
      let changed = 0;
      if (apply) {
        const { rows } = await client.query(`SELECT id, ${fields}, ${column} AS encrypted
          FROM public.${table} WHERE ${pending} ORDER BY id LIMIT $2 FOR UPDATE SKIP LOCKED`, [target, limit]);
        for (const row of rows) {
          const associated = context(row);
          const value = unsealFor(ring, associated, row.encrypted);
          const replacement = sealFor(ring, associated, value);
          if (unsealFor(ring, associated, replacement) !== value) throw new Error('Re-encryption self-check failed');
          await client.query(`UPDATE public.${table} SET ${column}=$2 WHERE id=$1`, [row.id, replacement]);
          changed++;
        }
      }
      const { rows: [{ remaining }] } = await client.query(`SELECT count(*)::int AS remaining FROM public.${table}
        WHERE ${pending}`, [target]);
      progress[table] = { changed, remaining };
    }
    await client.query('COMMIT');
    return progress;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

async function main() {
  if (process.argv.length !== 3 || !['status', 'apply', 'verify'].includes(process.argv[2])) {
    throw new Error('Specify status, apply or verify');
  }
  const ring = readKeyring();
  if (!ring?.id) throw new Error('Rotation requires an active keyring');
  const pool = new Pool({ connectionString: getDatabaseUrl('CREDENTIAL_ROTATION_DATABASE_URL'),
    connectionTimeoutMillis: 5000, statement_timeout: 15000, max: 1 });
  try {
    const mode = process.argv[2];
    const progress = mode === 'verify' ? await verify(pool, ring) : await rotate(pool, ring, mode === 'apply', 100);
    console.log(JSON.stringify(progress));
  } finally {
    await pool.end();
  }
}

async function verify(pool, ring) {
  const onlyActive = { id: ring.id, keys: new Map([[ring.id, ring.keys.get(ring.id)]]) };
  const client = await pool.connect();
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const progress = {};
    for (const { table, column, fields, context } of resources) {
      let after = null;
      let verified = 0;
      for (;;) {
        const { rows } = await client.query(`SELECT id, ${fields}, ${column} AS encrypted FROM public.${table}
          WHERE ($1::uuid IS NULL OR id > $1) ORDER BY id LIMIT 100`, [after]);
        if (!rows.length) break;
        for (const row of rows) unsealFor(onlyActive, context(row), row.encrypted);
        verified += rows.length;
        after = rows.at(-1).id;
      }
      progress[table] = { verified };
    }
    await client.query('COMMIT');
    return progress;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

if (require.main === module) main().catch(() => {
  console.error('Credential rotation did not complete. Verify the target, permissions and keyring.');
  process.exitCode = 1;
});

module.exports = { rotate, verify };
