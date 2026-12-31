const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtemp, readFile, writeFile, unlink, rmdir } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { spawnSync } = require('node:child_process');
const { withDatabase } = require('./environment');
const { runMigrations } = require('../src/config/migrations');

const baseline = '0001_recovered_baseline.sql';
const foundation = '0002_execution_reliability_foundation.sql';
const checkpoints = '0003_checkpoint_idempotency.sql';
const contracts = '0004_http_replay_contract.sql';
const failures = '0005_durable_failure_evidence.sql';
const idempotency = '0006_api_idempotency.sql';
const revisions = '0007_workflow_revision_history.sql';
const quota = '0008_execution_daily_quota.sql';
const migrations = [baseline, foundation, checkpoints, contracts, failures, idempotency, revisions, quota,
  '0009_developer_api_keys.sql', '0010_workflow_webhooks.sql', '0011_workflow_credentials.sql',
  '0012_oauth_identity_sessions.sql', '0013_webhook_diagnostics.sql',
  '0014_browser_session_controls.sql', '0015_execution_alerts.sql'];
const cli = join(__dirname, '../scripts/migrate.js');

test('fresh database supports read-only status, concurrent apply, and idempotent rerun', () =>
  withDatabase('fresh', async (pool, url) => {
    const cliStatus = spawnSync(process.execPath, [cli, 'status'], {
      env: { ...process.env, MIGRATION_DATABASE_URL: url }, encoding: 'utf8', timeout: 5000
    });
    assert.equal(cliStatus.status, 0);
    assert.match(cliStatus.stdout, /Pending: 0002_execution_reliability_foundation.sql/);
    const uninitialized = await pool.query("SELECT to_regclass('public.orqestra_schema_migrations') AS ledger");
    assert.equal(uninitialized.rows[0].ledger, null);

    const results = await Promise.all([
      runMigrations(pool, { apply: true }), runMigrations(pool, { apply: true })
    ]);
    assert.deepEqual(results.map(result => result.added.length).sort(), [0, migrations.length]);
    assert.deepEqual(await runMigrations(pool), { applied: migrations, added: [], pending: [] });
    assert.equal((await pool.query('SELECT count(*)::int AS count FROM orqestra_schema_migrations')).rows[0].count, migrations.length);
  })
);

test('recovered-schema adoption preserves queued executions, duplicate legacy steps, and extra columns', () =>
  withDatabase('recovered', async (pool, url) => {
    const recoveredSql = await readFile(join(__dirname, '../migrations', baseline), 'utf8');
    await pool.query(recoveredSql);
    await pool.query("ALTER TABLE public.workflows ADD COLUMN recovered_note text");
    await pool.query(`
      INSERT INTO users (email, password_hash) VALUES ('fixture@example.test', '');
      INSERT INTO workflows (user_id, name, trigger_type, config, recovered_note)
        VALUES (1, 'legacy workflow', 'cron', '{"steps":[]}', 'fixture note');
      INSERT INTO executions (workflow_id, user_id, status) VALUES (1, 1, 'queued');
      INSERT INTO execution_steps (execution_id, step_id, step_type, status)
        VALUES (1, 'same', 'log', 'pending'), (1, 'same', 'log', 'running');
    `);
    const cliApply = spawnSync(process.execPath, [cli, 'apply'], {
      env: { ...process.env, MIGRATION_DATABASE_URL: url }, encoding: 'utf8', timeout: 5000
    });
    assert.equal(cliApply.status, 0);
    assert.deepEqual((await runMigrations(pool)).applied, migrations);
    assert.equal((await pool.query('SELECT count(*) AS count FROM execution_steps WHERE action_idempotency_key IS NOT NULL OR action_replay_until IS NOT NULL')).rows[0].count, '0');
    assert.deepEqual((await pool.query(
      'SELECT status, execution_version, queue_job_id, workflow_snapshot FROM executions'
    )).rows, [{ status: 'queued', execution_version: null, queue_job_id: null, workflow_snapshot: null }]);
    assert.equal((await pool.query('SELECT count(*) AS count FROM execution_steps WHERE checkpoint_key IS NULL')).rows[0].count, '2');
    assert.equal((await pool.query('SELECT recovered_note FROM workflows')).rows[0].recovered_note, 'fixture note');
    const { rows: [revision] } = await pool.query('SELECT number, source, definition FROM workflow_revisions');
    assert.deepEqual(revision, { number: 1, source: 'baseline', definition: {
      config: { steps: [] }, name: 'legacy workflow', trigger_type: 'cron', cron_expression: null, schedule_enabled: false
    } });
    assert.equal((await pool.query('SELECT workflow_revision_number FROM executions')).rows[0].workflow_revision_number, null);

    const managed = (await pool.query(`
      INSERT INTO executions (workflow_id, user_id, status, execution_version, queue_job_id, scheduled_for)
      VALUES (1, 1, 'pending', 1, 'execution-2', '2026-01-01 00:00:00') RETURNING id
    `)).rows[0].id;
    const duplicateExecution = `
      INSERT INTO executions (workflow_id, user_id, status, queue_job_id, scheduled_for)
      VALUES (1, 1, 'pending', $1, $2)
    `;
    await assert.rejects(pool.query(duplicateExecution, ['execution-2', '2026-02-01']), { code: '23505' });
    await assert.rejects(pool.query(duplicateExecution, ['execution-3', '2026-01-01']), { code: '23505' });
    const checkpoint = `
      INSERT INTO execution_steps (execution_id, step_id, step_type, status, checkpoint_key)
      VALUES ($1, 'same', 'log', 'pending', 'same')
    `;
    await pool.query(checkpoint, [managed]);
    await assert.rejects(pool.query(checkpoint, [managed]), { code: '23505' });
    const enqueue = "INSERT INTO execution_outbox (execution_id, kind) VALUES ($1, 'execution.enqueue')";
    await pool.query(enqueue, [managed]);
    await assert.rejects(pool.query(enqueue, [managed]), { code: '23505' });
    const failure = `
      INSERT INTO execution_failures (execution_id, workflow_id, user_id, failure_code, summary, attempts_started)
      VALUES ($1, 1, 1, 'test_failure', 'test summary', 5)
    `;
    await pool.query(failure, [managed]);
    await assert.rejects(pool.query(failure, [managed]), { code: '23505' });
    await pool.query('DELETE FROM executions WHERE id=$1', [managed]);
    assert.equal((await pool.query('SELECT execution_id FROM execution_failures')).rows[0].execution_id, managed);
  })
);

test('incompatible baselines fail without recording or partially applying migrations', () =>
  withDatabase('incompatible', async pool => {
    await pool.query('CREATE TABLE public.users (id serial PRIMARY KEY, email integer UNIQUE NOT NULL)');
    await assert.rejects(runMigrations(pool, { apply: true }), /0001_recovered_baseline.sql failed/);
    const result = await pool.query("SELECT to_regclass('public.workflows') AS workflows, to_regclass('public.orqestra_schema_migrations') AS ledger");
    assert.deepEqual(result.rows[0], { workflows: null, ledger: null });
  })
);

test('a failed batch rolls back changes and an edited migration fails checksum validation', () =>
  withDatabase('rollback', async pool => {
    const directory = await mkdtemp(join(tmpdir(), 'orqestra-migration-test-'));
    const one = join(directory, '0001_first.sql');
    const two = join(directory, '0002_second.sql');
    try {
      await writeFile(one, 'CREATE TABLE public.rollback_fixture (id integer);\r\n');
      await writeFile(two, 'SELECT 1 / 0;\n');
      await assert.rejects(runMigrations(pool, { apply: true, directory }), /0002_second.sql failed/);
      assert.equal((await pool.query("SELECT to_regclass('public.rollback_fixture') AS name")).rows[0].name, null);
      assert.equal((await pool.query("SELECT to_regclass('public.orqestra_schema_migrations') AS name")).rows[0].name, null);
      await writeFile(two, 'SELECT 1;\n');
      await runMigrations(pool, { apply: true, directory });
      await writeFile(one, 'CREATE TABLE public.rollback_fixture (id integer);\n');
      assert.equal((await runMigrations(pool, { directory })).pending.length, 0);
      await writeFile(one, 'CREATE TABLE public.rollback_fixture (id text);\n');
      await assert.rejects(runMigrations(pool, { directory }), /history differs at version 1/);
    } finally {
      await Promise.all([unlink(one), unlink(two)]);
      await rmdir(directory);
    }
  })
);
