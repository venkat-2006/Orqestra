const fs = require('node:fs');
const path = require('node:path');
const { tmpdir } = require('node:os');
const { randomBytes, createHash } = require('node:crypto');
const assert = require('node:assert/strict');
const { runPgTool } = require('../scripts/pg-tools');
const { baselineEvidence } = require('../scripts/baseline-evidence');
const { runMigrations } = require('../src/config/migrations');

async function prepareRehearsal(pool, url, note) {
  const archive = process.env.ORQESTRA_REHEARSAL_ARCHIVE;
  if (!archive) {
    await runMigrations(pool, { apply: true });
    return;
  }
  const source = new URL(url);
  assert.equal(source.hostname, '127.0.0.1');
  assert.match(source.pathname, /^\/orqestra_test_[a-f0-9]{16}_rollout$/);
  assert.notEqual(source.port, '5432');
  const manifest = JSON.parse(fs.readFileSync(path.join(path.dirname(archive), 'manifest.json'), 'utf8'));
  assert.equal(fs.statSync(archive).size, manifest.size);
  assert.equal(createHash('sha256').update(fs.readFileSync(archive)).digest('hex'), manifest.sha256);
  runPgTool('pg_restore', ['--no-password', '--no-owner', '--no-privileges', '--single-transaction',
    '--exit-on-error', '--dbname=' + source.pathname.slice(1), archive], source);
  const before = await baselineEvidence(pool);
  assert.deepEqual(before, manifest.evidence, 'The restore must reproduce the backup snapshot');
  const indexes = ['executions_queue_job_id_key', 'executions_cron_occurrence_key',
    'execution_steps_checkpoint_key', 'execution_outbox_ready_idx',
    'executions_managed_reconcile_idx', 'execution_failures_unreceived_idx', 'api_idempotency_pkey',
    'api_idempotency_execution_id_key', 'workflow_revisions_pkey'];
  const keys = ['users_email_key', 'workflows_user_id_fkey', 'executions_workflow_id_fkey',
    'executions_user_id_fkey', 'execution_steps_execution_id_fkey'];
  const originalKeys = () => pool.query(
    'SELECT conname, pg_get_constraintdef(oid) AS definition FROM pg_constraint WHERE connamespace = $1::regnamespace AND conname = ANY($2) ORDER BY conname',
    ['public', keys]
  );
  const beforeKeys = (await originalKeys()).rows;
  assert.equal(beforeKeys.length, keys.length);
  const originalLedger = await runMigrations(pool);
  const existingManaged = (await pool.query(
    'SELECT count(*)::integer AS count FROM executions WHERE execution_version IS NOT NULL'
  )).rows[0].count;
  const apply = await runMigrations(pool, { apply: true });
  assert.deepEqual(apply.added, originalLedger.pending);
  const finalLedger = [...apply.applied, ...apply.added];
  assert.equal(finalLedger.length, 15);
  assert.deepEqual(await baselineEvidence(pool), before, 'All original projected rows must survive migration');
  assert.deepEqual((await originalKeys()).rows, beforeKeys);
  const { rows: installedIndexes } = await pool.query(`
    SELECT c.relname, i.indisvalid, i.indisunique
    FROM pg_index i JOIN pg_class c ON c.oid=i.indexrelid
    WHERE c.relnamespace='public'::regnamespace AND c.relname=ANY($1)
  `, [indexes]);
  assert.equal(installedIndexes.length, indexes.length);
  assert.ok(installedIndexes.every(row => row.indisvalid && (!/(?:_key|_pkey)$/.test(row.relname) || row.indisunique)));
  const repeat = await runMigrations(pool, { apply: true });
  assert.equal(repeat.added.length, 0);
  assert.deepEqual(repeat.applied, finalLedger);
  assert.equal((await pool.query(
    'SELECT count(*)::integer AS count FROM executions WHERE execution_version IS NOT NULL'
  )).rows[0].count, existingManaged);
  assert.equal((await pool.query(`SELECT count(*)::int AS missing FROM workflows w
    WHERE NOT EXISTS (SELECT 1 FROM workflow_revisions r WHERE r.workflow_id = w.id)`)).rows[0].missing, 0);

  const migrations = path.resolve(__dirname, '../migrations');
  const root = fs.realpathSync(tmpdir());
  const scratch = fs.mkdtempSync(path.join(root, 'orqestra-rollback-'));
  const table = 'rollback_probe_' + randomBytes(4).toString('hex');
  try {
    for (const file of fs.readdirSync(migrations)) fs.copyFileSync(path.join(migrations, file), path.join(scratch, file));
    fs.writeFileSync(path.join(scratch, '0016_rollback_probe.sql'), 'CREATE TABLE public.' + table + ' (id int); SELECT 1/0;');
    await assert.rejects(runMigrations(pool, { apply: true, directory: scratch }), /0016_rollback_probe.sql/);
    assert.equal((await pool.query('SELECT to_regclass($1) AS relation', ['public.' + table])).rows[0].relation, null);
    assert.deepEqual((await runMigrations(pool)).applied, finalLedger);
    assert.deepEqual(await baselineEvidence(pool), before);
  } finally {
    if (fs.realpathSync(scratch) !== scratch || path.dirname(scratch) !== root) throw new Error('Unexpected scratch directory');
    fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 3 });
  }

  note('Verified restore, migration and rollback on the copy: ' + JSON.stringify(
    Object.fromEntries(Object.entries(before).map(([table, row]) => [table, row.count ?? row]))
  ));
  // This happens only after preservation checks and only in this disposable copy.
  await pool.query("UPDATE workflows SET next_run_at=NULL WHERE trigger_type='cron'");
}

module.exports = { prepareRehearsal };
