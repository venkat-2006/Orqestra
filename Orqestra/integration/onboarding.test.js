const assert = require('node:assert/strict');
const { randomBytes, randomUUID, createHash } = require('node:crypto');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs/promises');
const path = require('node:path');
const { test } = require('node:test');
const { parseEnv } = require('node:util');
const { chromium } = require('playwright');
const { expect } = require('@playwright/test');
const { Pool } = require('pg');
const { testDatabase } = require('./environment');
const { allocatePorts, services, waitFor } = require('./process-fixtures');

test('tester ZIP instructions lead from checksum to SDK replay, failure inspection and shutdown',
  { timeout: 330_000 }, async () => {
    const db = testDatabase();
    const redisPort = Number(process.env.ORQESTRA_TEST_REDIS_PORT);
    assert.ok(redisPort > 1024 && ![6379, 6380].includes(redisPort));
    const zip = process.env.ORQESTRA_TESTER_ZIP;
    assert.ok(zip && path.isAbsolute(zip), 'Provide the absolute path to the private tester ZIP');
    const startTime = performance.now();
    const evidence = {};
    const milestone = name => { evidence[name] = Math.round(performance.now() - startTime); };
    const work = process.cwd();
    const unpacked = path.join(work, 'tester-zip');
    const install = path.join(work, 'orqestra-evaluation');
    const cwd = path.join(install, 'package');
    const privateDir = path.join(work, 'private');
    const state = path.join(privateDir, 'state');
    const runEnv = { ...process.env };
    for (const key of Object.keys(runEnv)) {
      if (/^(?:API_|OPS_|REDIS_|SCHEDULER_|WORKER_|ORQESTRA_|EXECUTION_|HTTP_|DASHBOARD_|CREDENTIAL_|OAUTH_|WEBHOOK|PRIVATE_WEBHOOK|JWT_|MIGRATION_|DATABASE_URL$|PORT$|PG)/.test(key)) {
        delete runEnv[key];
      }
    }
    await fs.mkdir(unpacked);
    await fs.mkdir(install);
    await fs.mkdir(privateDir, { mode: 0o700 });
    await fs.mkdir(state, { mode: 0o700 });
    const shell = (command, args, label, options = {}) => {
      const result = spawnSync(command, args, { cwd: install, timeout: 90_000, windowsHide: true,
        encoding: 'utf8', env: runEnv, ...options });
      if (result.status !== 0) {
        const missingRole = /role "orqestra_runtime" does not exist/.test(result.stderr ?? '');
        assert.fail(label + (missingRole ? ': grant file requires role orqestra_runtime' :
          ' failed (' + (result.error?.code ?? result.status ?? result.signal) + ')'));
      }
      return result.stdout;
    };
    if (process.platform === 'win32') {
      shell('tar.exe', ['-xf', zip, '-C', unpacked], 'Extract tester ZIP');
    } else {
      shell('unzip', ['-q', zip, '-d', unpacked], 'Extract tester ZIP');
    }
    const [digest, filename] = (await fs.readFile(path.join(unpacked, 'SHA256SUMS.txt'), 'utf8')).trim().split(/\s+/);
    assert.match(filename, /^orqestra-1\.0\.0-rc\.13\.tgz$/);
    const archive = path.join(unpacked, filename);
    assert.equal(createHash('sha256').update(await fs.readFile(archive)).digest('hex'), digest);
    shell('tar', ['-xzf', archive, '-C', install], 'Extract verified archive');
    const guide = await fs.readFile(path.join(unpacked, 'INDEPENDENT_ONBOARDING.md'), 'utf8');
    for (const [extra, bundled] of [['log-workflow.yaml', 'log-workflow.yaml'], ['run-health.yaml', 'starters/run-health.yaml']]) {
      const normalize = text => text.replaceAll('\r\n', '\n').trimEnd();
      assert.equal(normalize(await fs.readFile(path.join(unpacked, 'examples', extra), 'utf8')),
        normalize(await fs.readFile(path.join(cwd, 'examples', bundled), 'utf8')));
    }
    milestone('archiveVerifiedMs');

    const npm = process.env.npm_execpath;
    assert.ok(npm, 'Invoke with npm run test:integration -- onboarding');
    const node = (args, label) => shell(process.execPath, args, label, { cwd });
    node([npm, 'ci', '--omit=dev'], 'Documented clean dependency installation');
    milestone('dependenciesInstalledMs');

    const registrySql = guide.match(/\x60{3}sql\s*([\s\S]+?)\x60{3}/)?.[1];
    assert.ok(registrySql, 'Missing setup SQL in the supplied guide');
    const statements = registrySql.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
    const roles = statements.flatMap(line => [...line.matchAll(/^CREATE ROLE (orqestra_(?:eval_owner|eval_runtime|runtime)) LOGIN /g)].map(match => match[1]));
    assert.equal(roles.length, 2);
    const [owner, runtime] = roles;
    const admin = new Pool({ connectionString: db.href });
    const passwords = roles.map(() => randomBytes(24).toString('hex'));
    try {
      for (const line of statements) {
        if (!line.startsWith('\\password ')) {
          assert.match(line, /^(?:CREATE (?:ROLE orqestra_\w+ LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE|DATABASE orqestra_eval OWNER orqestra_\w+)|REVOKE CONNECT ON DATABASE orqestra_eval FROM PUBLIC|GRANT CONNECT ON DATABASE orqestra_eval TO orqestra_\w+);$/);
          await admin.query(line);
        } else {
          const role = line.slice('\\password '.length);
          assert.ok(roles.includes(role));
          await admin.query(`ALTER ROLE ${role} PASSWORD '${passwords[roles.indexOf(role)]}'`);
        }
      }
    } finally { await admin.end(); }
    const urlFor = index => {
      const url = new URL(db);
      url.pathname = '/orqestra_eval';
      url.username = roles[index];
      url.password = passwords[index];
      return url.href;
    };
    const [port, worker, scheduler, control] = await allocatePorts(4);
    assert.ok([port, worker, scheduler, control].every(value => ![3001, 4001, 4002, 4301].includes(value)));
    const origin = 'http://127.0.0.1:' + port;
    const runtimeEnv = path.join(privateDir, 'runtime.env');
    const migrationEnv = path.join(privateDir, 'migration.env');
    const sdkEnv = path.join(privateDir, 'sdk-test.env');
    const envFile = file => '--env-file=' + file;
    const writeEnv = (file, values) => fs.writeFile(file,
      Object.entries(values).map(([key, value]) => key + '=' + JSON.stringify(String(value))).join('\n') + '\n', { mode: 0o600 });
    node(['scripts/init-local-config.js', runtimeEnv], 'Generate private configuration');
    const config = { ...parseEnv(await fs.readFile(runtimeEnv, 'utf8')), DATABASE_URL: urlFor(1),
      REDIS_PASSWORD: process.env.ORQESTRA_TEST_REDIS_PASSWORD, REDIS_PORT: redisPort, ORQESTRA_LOCAL_STATE_DIR: state,
      PORT: port, WORKER_HEALTH_PORT: worker, SCHEDULER_HEALTH_PORT: scheduler, ORQESTRA_LOCAL_CONTROL_PORT: control,
      REDIS_PREFIX: 'onboarding-' + process.env.ORQESTRA_TEST_ID };
    await writeEnv(runtimeEnv, config);
    await writeEnv(migrationEnv, { MIGRATION_DATABASE_URL: urlFor(0) });
    const packaged = (file, script, args, label) => node([envFile(file), script, ...args], label);
    const preflight = (...args) => JSON.parse(packaged(runtimeEnv, 'scripts/preflight.js', args, 'Dependency preflight'));
    const manage = action => JSON.parse(packaged(runtimeEnv, 'scripts/manage-local.js', [action], 'Supervisor ' + action));
    assert.equal(preflight('--dependencies-only').postgres, 'ready');
    packaged(migrationEnv, 'scripts/migrate.js', ['status'], 'Migration status');
    packaged(migrationEnv, 'scripts/migrate.js', ['apply'], 'Create schema');
    const psql = process.env.TEST_PG_BIN ? path.join(process.env.TEST_PG_BIN, process.platform === 'win32' ? 'psql.exe' : 'psql') : 'psql';
    shell(psql, ['-w', '-h', '127.0.0.1', '-p', db.port, '-U', owner, '-d', 'orqestra_eval',
      '-v', 'ON_ERROR_STOP=1', '-f', 'DEPLOYMENT.sql'], 'Apply documented least-privilege grants',
    { cwd, env: { ...runEnv, PGPASSWORD: passwords[0] } });
    assert.equal(preflight().pending_migrations, 0);
    milestone('configuredMs');

    const bootstrapGroup = services(runEnv);
    const ready = () => waitFor(() => fetch(origin + '/ready').then(result => result.ok, () => false), 'private API');
    const browser = await chromium.launch();
    let supervised = false;
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    const user = { email: 'independent-fixture@example.test', password: randomUUID() };
    const fields = async () => {
      await page.getByLabel('Email', { exact: true }).fill(user.email);
      await page.getByLabel('Password', { exact: true }).fill(user.password);
    };
    async function captured(route, action, status) {
      const [response] = await Promise.all([
        page.waitForResponse(item => new URL(item.url()).pathname === route && item.request().method() === 'POST'),
        action()
      ]);
      assert.equal(response.status(), status);
      return response.json();
    }
    const dashboard = () => page.goto(origin + '/dashboard/');
    const link = name => page.getByRole('link', { name, exact: true }).first();
    const button = name => page.getByRole('button', { name, exact: true });
    const login = async () => {
      await dashboard();
      await page.reload();
      await expect(button('Register')).toHaveCount(0);
      await fields();
      return (await captured('/auth/login', () => button('Sign in').click(), 200)).token;
    };
    async function importWorkflow(file) {
      await link('Workflows').click();
      await page.getByLabel('JSON or YAML file').setInputFiles(path.join(cwd, 'examples', file));
      return captured('/workflows/import', () => button('Import').click(), 200);
    }
    async function runWorkflow(id) {
      return (await captured('/executions/' + id + '/trigger', () => button('Run saved workflow').click(), 202)).execution_id;
    }
    try {
      await writeEnv(runtimeEnv, { ...config, API_SIGNUP_ENABLED: 'true' });
      const api = bootstrapGroup.start(path.join(cwd, 'scripts/service.js'), {},
        [envFile(runtimeEnv)], ['api']);
      await ready();
      await dashboard();
      await button('Register').click();
      await fields();
      await captured('/auth/signup', () => button('Create account').click(), 200);
      await bootstrapGroup.stop(api);
      await writeEnv(runtimeEnv, config);
      supervised = true;
      assert.equal(manage('start').state, 'running');
      assert.equal(Object.values(manage('status').roles).filter(role => role.running).length, 5);
      await ready();
      const jwt = await login();
      const { OrqestraClient } = require(path.join(cwd, 'sdk'));
      const member = new OrqestraClient({ origin, token: jwt });
      const log = await importWorkflow('log-workflow.yaml');
      const manual = await member.waitForExecution(await runWorkflow(log.id));
      assert.equal(manual.execution.status, 'success');
      assert.ok(manual.steps.some(step => step.step_id === 'hello' && step.status === 'success'));
      milestone('firstWorkflowMs');

      await link('Settings').click();
      await expect(page.getByRole('heading', { name: 'Developer API keys' })).toBeVisible();
      await page.getByLabel('Key name').fill('Independent test');
      await page.locator('select[name=workflow]').selectOption(String(log.id));
      await page.locator('input[name=scope][value="execution:read"]').check();
      const issued = await captured('/api-keys', () => button('Create API key').click(), 201);
      await writeEnv(sdkEnv, { ORQESTRA_TEST_API_KEY: issued.key, ORQESTRA_TEST_WORKFLOW_ID: log.id,
        ORQESTRA_TEST_EVENT_ID: randomUUID(), ORQESTRA_API_ORIGIN: origin });
      const sdkExample = guide.match(/\x60{3}js\s*([\s\S]+?)\x60{3}/)?.[1];
      assert.ok(sdkExample, 'Missing SDK example in the supplied guide');
      await fs.writeFile(path.join(cwd, 'sdk-smoke.cjs'), sdkExample.replace(/^ {3}/gm, ''));
      const first = packaged(sdkEnv, 'sdk-smoke.cjs', [], 'Supplied SDK example');
      assert.equal(packaged(sdkEnv, 'sdk-smoke.cjs', [], 'Replay supplied SDK example'), first);
      const executionId = Number(first.match(/executionId:\s*(\d+)/)?.[1]);
      assert.ok(executionId && executionId !== manual.execution.id);
      milestone('sdkReplayMs');

      const probe = await importWorkflow('starters/run-health.yaml');
      const failed = await member.waitForExecution(await runWorkflow(probe.id));
      assert.equal(failed.execution.status, 'failed');
      assert.equal(failed.steps.find(step => step.step_id === 'health').status, 'failed');
      assert.equal(failed.steps.find(step => step.step_id === 'checkpoint').status, 'skipped');
      await page.evaluate(id => { window.location.hash = 'executions/' + id; }, failed.execution.id);
      await expect(page.getByRole('heading', { name: 'Step timeline' })).toBeVisible();
      const evidencePool = new Pool({ connectionString: urlFor(1) });
      try {
        const { rows: [receipts] } = await evidencePool.query(
          'SELECT count(*)::int AS n FROM api_idempotency WHERE execution_id=$1', [executionId]);
        assert.equal(receipts.n, 1);
      } finally { await evidencePool.end(); }
      milestone('failureDiagnosedMs');

      assert.equal(manage('restart').state, 'running');
      await ready();
      const resumed = new OrqestraClient({ origin, token: await login() });
      assert.equal((await resumed.getExecution(executionId)).steps[0].status, 'success');
      await link('Settings').click();
      page.once('dialog', dialog => dialog.accept());
      await button('Revoke').click();
      await expect(page.getByText(/^Revoked /)).toBeVisible();
      const machine = new OrqestraClient({ origin, apiKey: issued.key });
      await assert.rejects(machine.getExecution(executionId), { status: 401 });
      assert.equal(manage('stop').state, 'stopped_or_unmanaged');
      supervised = false;
      await assert.rejects(fetch(origin + '/ready', { signal: AbortSignal.timeout(5000) }));
      milestone('stoppedMs');
      console.log('ORQESTRA_ONBOARDING ' + JSON.stringify({ platform: process.platform, archiveSha256: digest, ...evidence }));
    } finally {
      try { if (supervised) manage('stop'); }
      finally { try { await browser.close(); } finally { await bootstrapGroup.close(); } }
    }
  });
