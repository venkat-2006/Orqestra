const assert = require('node:assert/strict');
const { createHash, randomBytes, randomUUID } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { readFile, mkdir } = require('node:fs/promises');
const path = require('node:path');
const { test } = require('node:test');
const { parseEnv } = require('node:util');
const { chromium } = require('playwright');
const { withDatabase } = require('./environment');
const { services, allocatePorts, waitFor } = require('./process-fixtures');
const { version } = require('../package.json');

test('clean production installation uses the verified archive, least privileges, CLI and dashboard', { timeout: 240000 }, () =>
  withDatabase('release', async (pool, databaseUrl) => {
    const installStarted = performance.now();
    const filename = 'orqestra-' + version + '.tgz';
    const artifacts = path.resolve(__dirname, '../dist/release');
    const archive = path.join(artifacts, filename);
    const sha = createHash('sha256').update(await readFile(archive)).digest('hex');
    assert.equal((await readFile(path.join(artifacts, 'SHA256SUMS.txt'), 'utf8')).trim(), sha + '  ' + filename);
    const dir = path.resolve('packed-release');
    await mkdir(dir);
    execFileSync('tar', ['-xzf', archive, '-C', dir]);
    const cwd = path.join(dir, 'package');
    const [port, workerPort, schedulerPort] = await allocatePorts(3);
    const redisPort = Number(process.env.ORQESTRA_TEST_REDIS_PORT);
    assert.ok(redisPort > 1024 && ![6379, 6380].includes(redisPort));
    const origin = 'http://127.0.0.1:' + port;
    const operator = randomBytes(32).toString('hex');
    const runtimePassword = randomBytes(24).toString('hex');
    const runtime = new URL(databaseUrl);
    runtime.username = 'orqestra_runtime';
    runtime.password = runtimePassword;
    // This administrative connection is the generated disposable test database.
    await pool.query("CREATE ROLE orqestra_runtime LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE PASSWORD '" + runtimePassword + "'");
    const env = { ...process.env, ORQESTRA_PROFILE: 'production', DASHBOARD_ENABLED: 'true',
      ORQESTRA_HOSTED_STAGING: 'true', EXECUTION_DAILY_QUOTA: '2', OPS_RECOVERY_ENABLED: 'false', HTTP_ALLOWED_ORIGINS: '',
      DATABASE_URL: runtime.href, PORT: String(port), REDIS_PORT: String(redisPort),
      REDIS_PREFIX: 'release-' + process.env.ORQESTRA_TEST_ID, OPS_TOKEN: operator,
      WORKER_HEALTH_PORT: String(workerPort), SCHEDULER_HEALTH_PORT: String(schedulerPort) };
    delete env.API_SIGNUP_ENABLED;
    delete env.SCHEDULER_ENABLED;
    const runNode = (args, extra = {}, timeout = 30000) => execFileSync(process.execPath, args, {
      env: { ...env, ...extra }, cwd, timeout, windowsHide: true, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe']
    });
    const npm = process.env.npm_execpath;
    assert.ok(npm, 'Run the release smoke through npm run test:release');
    try {
      const privateDir = path.resolve('clean-room-secrets');
      await mkdir(privateDir, { mode: 0o700 });
      const generated = path.join(privateDir, 'runtime.env');
      runNode(['scripts/init-local-config.js', generated]);
      const template = parseEnv(await readFile(generated, 'utf8'));
      assert.ok(!template.DATABASE_URL && !template.REDIS_PASSWORD && template.API_SIGNUP_ENABLED === 'false');
      const secrets = [template.JWT_SECRET, template.OPS_TOKEN, template.CREDENTIAL_ENCRYPTION_KEY];
      assert.ok(secrets.every(value => /^[a-f0-9]{64}$/.test(value)) && new Set(secrets).size === 3);
      assert.throws(() => runNode(['scripts/init-local-config.js', generated]), { status: 1 });
      runNode([npm, 'ci', '--omit=dev', '--no-audit', '--no-fund'], {}, 90000);
      runNode(['scripts/migrate.js', 'apply'], { MIGRATION_DATABASE_URL: databaseUrl });
      await pool.query(await readFile(path.join(cwd, 'DEPLOYMENT.sql'), 'utf8'));
      assert.equal(JSON.parse(runNode(['scripts/preflight.js'])).pending_migrations, 0);
      console.log(JSON.stringify({ cleanInstallAndPreflightMs: Math.round(performance.now() - installStarted) }));
    } catch (error) {
      assert.fail('Clean installation, migrations or preflight failed (exit ' + (error.status ?? 'unknown') + ')');
    }
    const group = services(env);
    const launch = (role, extra) => group.start(path.join(cwd, 'scripts/service.js'), extra, [], [role]);
    const available = () => waitFor(() => fetch(origin + '/ready').then(r => r.ok, () => false), 'installed API');
    let browser;
    try {
      const bootstrap = launch('api', { API_SIGNUP_ENABLED: 'true', ORQESTRA_HOSTED_STAGING: 'false' });
      await available();
      const user = { email: 'release-smoke@example.test', password: randomUUID() };
      const signup = await fetch(origin + '/auth/signup', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(user) });
      assert.equal(signup.status, 200);
      const { token } = await signup.json();
      await group.stop(bootstrap);
      launch('api');
      for (const role of ['worker', 'dispatcher', 'dlq', 'scheduler']) launch(role);
      await available();
      const settings = await fetch(origin + '/auth/settings');
      assert.equal(settings.headers.get('cache-control'), 'no-store');
      assert.deepEqual(await settings.json(), { registration_enabled: false });
      assert.equal((await fetch(origin + '/auth/signup', { method: 'POST' })).status, 404);
      await assert.rejects(pool.query('SET ROLE orqestra_runtime; CREATE TABLE public.permission_test(id int)'), { code: '42501' });
      const { rows: [historyAcl] } = await pool.query(`SELECT
        has_table_privilege('orqestra_runtime', 'workflow_revisions', 'SELECT,INSERT') AS read_append,
        has_table_privilege('orqestra_runtime', 'workflow_revisions', 'UPDATE,DELETE,TRUNCATE') AS edit_history`);
      assert.deepEqual(historyAcl, { read_append: true, edit_history: false });
      const { rows: [controlsAcl] } = await pool.query(`SELECT
        has_table_privilege('orqestra_runtime', 'oauth_identities', 'DELETE') AS unlink_identity,
        has_table_privilege('orqestra_runtime', 'oauth_identities', 'UPDATE') AS edit_identity,
        has_table_privilege('orqestra_runtime', 'execution_alert_preferences', 'UPDATE') AS edit_preferences,
        has_table_privilege('orqestra_runtime', 'execution_alert_preferences', 'DELETE') AS delete_preferences,
        has_table_privilege('orqestra_runtime', 'execution_alert_deliveries', 'DELETE') AS prune_deliveries,
        has_table_privilege('orqestra_runtime', 'execution_alert_deliveries', 'TRUNCATE') AS truncate_deliveries`);
      assert.deepEqual(controlsAcl, { unlink_identity: true, edit_identity: false, edit_preferences: true,
        delete_preferences: false, prune_deliveries: true, truncate_deliveries: false });
      const { dashboardScenario } = await import('../browser/scenario.mjs');
      browser = await chromium.launch();
      const onboarding = performance.now();
      const run = await dashboardScenario(await browser.newPage(), { origin, operator, createUser: false, user, name: 'Packaged runtime smoke' });
      console.log(JSON.stringify({ packagedDashboardFirstSuccessfulWorkflowMs: Math.round(performance.now() - onboarding) }));
      assert.equal(JSON.parse(runNode(['cli/index.js', '--api', origin, '--json', 'execution', 'status', String(run.execution)],
        { ORQESTRA_TOKEN: token })).execution.status, 'success');
      const { OrqestraClient } = require(path.join(cwd, 'sdk'));
      const sdk = new OrqestraClient({ origin, token });
      const order = await sdk.importWorkflow({ format: 'yaml', document: await readFile(path.join(cwd, 'examples/order-workflow.yaml'), 'utf8') });
      const issue = await fetch(origin + '/api-keys', {
        method: 'POST', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'Release fixture', workflow_id: order.id, expires_in_days: 1,
          scopes: ['execution:trigger', 'execution:read'] })
      });
      assert.equal(issue.status, 201);
      const machine = new OrqestraClient({ origin, apiKey: (await issue.json()).key });
      const paidOrder = { idempotencyKey: randomUUID(), inputs: { order_id: 'fixture-order', total_cents: 2599 } };
      const receipt = await machine.triggerWorkflow(order.id, paidOrder);
      assert.equal((await machine.triggerWorkflow(order.id, paidOrder)).execution_id, receipt.execution_id);
      await assert.rejects(machine.triggerWorkflow(order.id, { ...paidOrder, idempotencyKey: randomUUID() }), { status: 429 });
      await waitFor(async () => (await machine.getExecution(receipt.execution_id)).execution.status === 'success', 'SDK workflow checkpoints');
      const completed = await machine.getExecution(receipt.execution_id);
      assert.deepEqual(completed.steps.find(step => step.step_id === 'reporting-record').output,
        { values: { order_reference: 'fixture-order', amount_cents: 2599 }, missing: [] });
      await pool.query('UPDATE execution_daily_quota SET utc_day=utc_day-1');
      const probe = await sdk.importWorkflow({ format: 'yaml',
        document: await readFile(path.join(cwd, 'examples/starters/run-health.yaml'), 'utf8') });
      const denied = await sdk.triggerWorkflow(probe.id, { idempotencyKey: randomUUID() });
      const failed = await sdk.waitForExecution(denied.execution_id, { deadlineMs: 25000 });
      assert.equal(failed.execution.status, 'failed');
      assert.equal(failed.steps.find(step => step.step_id === 'health').status, 'failed');
    } finally {
      try { await browser?.close(); } finally { await group.close(); }
    }
  })
);
