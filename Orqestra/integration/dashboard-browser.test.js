const assert = require('node:assert/strict');
const { randomBytes, randomUUID } = require('node:crypto');
const { test } = require('node:test');
const { chromium, firefox, webkit } = require('playwright');
const { expect } = require('@playwright/test');
const { withDatabase } = require('./environment');
const { runMigrations } = require('../src/config/migrations');
const { allocatePorts, services, waitFor } = require('./process-fixtures');

const browsers = { chromium, firefox, webkit };
const engine = process.env.ORQESTRA_TEST_BROWSER || 'chromium';
const expandedAudit = process.env.ORQESTRA_UI_AUDIT === '1';
assert.ok(Object.hasOwn(browsers, engine), 'Unsupported Playwright engine');

test(`${engine}: public experience is isolated and the dashboard completes a real DAG`, { timeout: expandedAudit ? 240000 : 150000 }, () =>
  withDatabase('browser', async (pool, databaseUrl) => {
    await runMigrations(pool, { apply: true });
    const [port, workerPort, schedulerPort] = await allocatePorts(3);
    const operator = randomBytes(32).toString('hex');
    const origin = 'http://127.0.0.1:' + port;
    const redisPort = Number(process.env.ORQESTRA_TEST_REDIS_PORT);
    assert.ok(redisPort > 1024 && ![6379, 6380].includes(redisPort));
    const group = services({ ...process.env, PORT: String(port), DATABASE_URL: databaseUrl, DASHBOARD_ENABLED: 'true',
      REDIS_HOST: '127.0.0.1', REDIS_PORT: String(redisPort), REDIS_PASSWORD: process.env.ORQESTRA_TEST_REDIS_PASSWORD,
      REDIS_PREFIX: 'browser-' + process.env.ORQESTRA_TEST_ID, OPS_TOKEN: operator, OPS_RECOVERY_ENABLED: 'false',
      WORKER_HEALTH_PORT: String(workerPort), SCHEDULER_HEALTH_PORT: String(schedulerPort), SCHEDULER_ENABLED: 'false',
      CREDENTIAL_ENCRYPTION_KEY: randomBytes(32).toString('hex'), HTTP_ALLOWED_ORIGINS: 'https://slack.com',
      EXECUTION_ALERTS_ENABLED: 'true', ALERT_DASHBOARD_ORIGIN: origin });
    let browser;
    try {
      const api = group.start('server.js');
      let readiness = 'unreachable';
      try {
        await waitFor(async () => {
          try {
            const response = await fetch(origin + '/ready', { signal: AbortSignal.timeout(3000) });
            readiness = String(response.status);
            if (response.status === 503) {
              const { dependencies } = await response.json();
              readiness += ` (PostgreSQL ${dependencies?.postgres === true}, Redis ${dependencies?.redis === true})`;
            }
            return response.ok;
          } catch {
            return false;
          }
        }, 'isolated dashboard API', 25000, 1250);
      } catch (error) {
        group.assertRunning(api);
        throw new Error(`${error.message}. Last probe: ${readiness}`, { cause: error });
      }
      group.start('workers/executionWorker.js');
      group.start('queue/outboxDispatcher.js');
      group.start('deadletter/dlqWorker.js');
      group.start('scheduler/schedulerService.js');
      const html = await fetch(origin + '/dashboard/');
      assert.equal(html.status, 200);
      assert.match(html.headers.get('content-security-policy'), /frame-ancestors 'none'/);
      assert.match((await html.text()), /noindex, nofollow/);
      assert.equal((await fetch(origin + '/dashboard/.env')).status, 404);
      const landing = await (await fetch(origin + '/')).text();
      assert.match(landing, /<h1>Everything<br\/>in <em>sync\.<\/em><\/h1>/);
      assert.doesNotMatch(landing, /preload-helper|flow-.*\.js|docs\/api\/index\.js/);
      const { dashboardScenario } = await import('../browser/scenario.mjs');
      const { publicScenario, auditLanding } = await import('../browser/public-scenario.mjs');
      browser = await browsers[engine].launch();
      const publicPage = await browser.newPage();
      try { await publicScenario(publicPage,origin,{clipboardPermissions:engine === 'chromium'}); } finally { await publicPage.close(); }
      await auditLanding(browser,origin);
      const reference = await browser.newPage();
      const outbound = [];
      reference.on('request', request => {
        if (!request.url().startsWith(origin+'/')) outbound.push(request.url());
      });
      await reference.goto(origin+'/docs/api/');
      await reference.getByRole('heading',{name:'Orqestra API',exact:true}).waitFor();
      assert.equal((await (await reference.request.get(origin+'/openapi.json')).json()).info.version, require('../package.json').version);
      const { preview } = await import('../browser/public-scenario.mjs');
      await preview(reference,'15-api-reference',false);
      await reference.getByRole('button',{name:/Test Request.*auth\/settings/i}).click();
      const send = reference.getByRole('button',{name:/^Send Request/});
      const [reply] = await Promise.all([reference.waitForResponse(
        response=>response.url()===origin+'/auth/settings' && response.request().method()==='GET'),send.click()]);
      assert.equal(reply.status(),200);
      assert.equal(typeof (await reply.json()).registration_enabled,'boolean');
      expect(outbound).toEqual([]);
      await reference.close();
      assert.equal((await pool.query('SELECT count(*)::int AS count FROM executions')).rows[0].count,0);
      const page = await browser.newPage();
      const user = { email: 'dashboard@example.test', password: randomUUID() };
      const run = await dashboardScenario(page, { origin, operator, createUser: true,
        user, name: 'Dashboard smoke', verifyLayout: true });
      const { rows: [row] } = await pool.query('SELECT status, workflow_id FROM executions WHERE id=$1', [run.execution]);
      assert.deepEqual(row, { status: 'success', workflow_id: run.workflow });
      assert.equal((await pool.query('SELECT count(*)::int AS count FROM api_idempotency')).rows[0].count, 1);
      if (expandedAudit) {
        const { selectOrCreate } = await import('../browser/session.mjs');
        await page.setViewportSize({ width: 1440, height: 880 });
        await selectOrCreate(page, user, false);
        const routes = [
          ['overview', 'Overview'], ['workflows', 'Workflows'],
          ['workflows/' + run.workflow, 'Dashboard smoke'], ['executions', 'Executions'],
          ['executions/' + run.execution, 'Execution #' + run.execution],
          ['settings', 'Settings']
        ];
        const measurements = [];
        for (const theme of ['dark', 'light']) {
          await page.setViewportSize({ width: 1440, height: 880 });
          await page.getByRole('banner').getByRole('combobox', { name: 'Color theme' }).selectOption(theme);
          for (const [route, heading] of routes) {
            await page.evaluate(target => { window.location.hash = target; }, route);
            await expect(page.getByRole('heading', { name: heading, exact: true })).toBeVisible();
            for (const width of [320, 375, 390, 768, 1024, 1440, 1920]) {
              await page.setViewportSize({ width, height: 880 });
              const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
              measurements.push({ route, theme, width, overflow });
              if (overflow > 1) await preview(page, `audit-${route.replace('/', '-')}-${theme}-${width}`, false);
            }
          }
        }
        const overflow = measurements.filter(item => item.overflow > 1);
        console.log('ORQESTRA_UI_AUDIT ' + JSON.stringify({ engine, checks: measurements.length, overflow }));
        assert.deepEqual(overflow, [], 'The workspace should not scroll horizontally at page level');
      }
      await page.close();
      const inputPage = await browser.newPage({viewport:{width:768,height:940}});
      await inputPage.goto(origin + '/dashboard/');
      const { selectOrCreate } = await import('../browser/session.mjs');
      await selectOrCreate(inputPage, { email: 'parameters-browser@example.test', password: randomUUID() }, true);
      await expect(inputPage.getByRole('heading',{name:'Overview'})).toBeVisible();
      await inputPage.goto(origin + '/dashboard/#workflows/new?template=typed-report');
      await expect(inputPage.getByLabel('Workflow name')).toHaveValue('Prepare a report request');
      await inputPage.getByText('Input definitions', { exact: true }).click();
      const regionEditor = inputPage.getByRole('group', { name: 'region', exact: true });
      await regionEditor.getByLabel('Description').fill('Report region shown on the run form.');
      await inputPage.getByRole('button', { name: 'Add input' }).click();
      const optional = inputPage.getByRole('group', { name: 'input_1', exact: true });
      await optional.getByLabel('Type').selectOption('boolean');
      await optional.getByLabel('Set default').check();
      await optional.getByLabel('Default value').selectOption('true');
      await inputPage.getByRole('button', { name: 'Remove input_1' }).click();
      await preview(inputPage,'19-input-authoring');
      await inputPage.getByRole('button',{name:'Save workflow'}).click();
      await inputPage.getByRole('button',{name:'Run saved workflow'}).click();
      await inputPage.getByLabel('region (required)').fill('west');
      await expect(inputPage.getByText('Report region shown on the run form.')).toBeVisible();
      await preview(inputPage,'18-run-inputs-tablet');
      await inputPage.getByRole('button',{name:'Submit run'}).click();
      await expect(inputPage.getByRole('heading',{name:/^Execution #/})).toBeVisible();
      const inputExecution = Number(new URL(inputPage.url()).hash.split('/').at(-1));
      await waitFor(async () => (await pool.query("SELECT 1 FROM executions WHERE id=$1 AND status='success'", [inputExecution])).rowCount,
        'successful parameterized workflow');
      const { rows: [inputStep] } = await pool.query("SELECT output FROM execution_steps WHERE execution_id=$1 AND step_id='report-request'", [inputExecution]);
      assert.deepEqual(inputStep.output, { values: { region: 'west', days: 7 }, missing: [] });
      await inputPage.getByRole('link', { name: 'Settings', exact: true }).click();
      await inputPage.getByLabel('Key name').fill('Application fixture');
      await inputPage.getByRole('button', { name: 'Create API key' }).click();
      const revealed = inputPage.getByRole('textbox', { name: 'One-time secret value' });
      assert.ok((await revealed.inputValue()).startsWith('oqk_'));
      await inputPage.getByRole('button', { name: 'Dismiss secret' }).click();
      await expect(revealed).toHaveCount(0);
      await expect(inputPage.getByText('Application fixture', { exact: true })).toBeVisible();
      await inputPage.getByLabel('Credential name').fill('Alert fixture');
      await inputPage.getByLabel('HTTPS origin').fill('https://slack.com');
      await inputPage.getByLabel('Bearer token').fill(randomBytes(24).toString('hex'));
      await inputPage.getByRole('button', { name: 'Save credential' }).click();
      await inputPage.getByLabel('Slack channel ID').fill('C12345678');
      await inputPage.getByLabel('Vault credential').selectOption({ label: 'Alert fixture (version 1)' });
      await inputPage.getByLabel('Only when execution retries are exhausted').check();
      await inputPage.getByRole('button', { name: 'Save and enable alerts' }).click();
      await expect(inputPage.getByRole('button', { name: 'Turn off alerts' })).toBeVisible();
      await expect(inputPage.getByLabel('Only when execution retries are exhausted')).toBeChecked();
      await expect(inputPage.getByLabel('Vault credential')).not.toHaveValue('');
      assert.deepEqual((await pool.query('SELECT enabled,retry_exhaustion_only FROM execution_alert_preferences')).rows,
        [{ enabled: true, retry_exhaustion_only: true }]);
      if (engine === 'chromium') {
        for (const theme of ['light', 'dark']) {
          await inputPage.getByRole('banner').getByRole('combobox', { name: 'Color theme' }).selectOption(theme);
          await preview(inputPage, '20-developer-settings-' + theme);
        }
      }
      if (process.env.ORQESTRA_GRAPH_TIMING === '1') {
        for (const size of [10, 50, 100]) {
          const durations = [];
          const steps = Array.from({ length: size }, (_, index) => ({ id: 'step-' + index, type: 'log',
            depends_on: index < 8 ? [] : ['step-' + (index - 8)] }));
          const { rows: [fixture] } = await pool.query(
            "INSERT INTO workflows (user_id,name,trigger_type,config) SELECT id,'Representative graph','manual',$1 FROM users WHERE email=$2 RETURNING id",
            [{ steps }, 'parameters-browser@example.test']);
          for (let index = 0; index < 3; index++) {
            await inputPage.getByRole('link', { name: 'Workflows', exact: true }).first().click();
            await expect(inputPage.getByRole('heading', { name: 'Workflows', exact: true })).toBeVisible();
            const start = await inputPage.evaluate(id => {
              window.location.hash = '#workflows/' + id;
              return performance.now();
            }, fixture.id);
            await expect(inputPage.locator('.react-flow__node')).toHaveCount(size + 1);
            durations.push(Math.round(await inputPage.evaluate(() => performance.now()) - start));
          }
          console.log(JSON.stringify({ engine, nodes: size + 1, routeToNodesMs: durations }));
        }
      }
    } finally {
      try { await browser?.close(); } finally { await group.close(); }
    }
  })
);
