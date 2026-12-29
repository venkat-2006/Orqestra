const assert = require('node:assert/strict');
const { randomBytes, randomUUID } = require('node:crypto');
const { test } = require('node:test');
const { chromium } = require('playwright');
const { expect } = require('@playwright/test');
const { withDatabase } = require('./environment');
const { runMigrations } = require('../src/config/migrations');
const { allocatePorts, services, waitFor } = require('./process-fixtures');

test('the built public experience is isolated and the dashboard completes a real log-only DAG', { timeout: 150000 }, () =>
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
      WORKER_HEALTH_PORT: String(workerPort), SCHEDULER_HEALTH_PORT: String(schedulerPort), SCHEDULER_ENABLED: 'false' });
    let browser;
    try {
      group.start('server.js');
      group.start('workers/executionWorker.js');
      group.start('queue/outboxDispatcher.js');
      group.start('deadletter/dlqWorker.js');
      group.start('scheduler/schedulerService.js');
      await waitFor(() => fetch(origin + '/ready').then(r => r.ok, () => false), 'isolated dashboard API');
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
      browser = await chromium.launch();
      const publicPage = await browser.newPage();
      try { await publicScenario(publicPage,origin); } finally { await publicPage.close(); }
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
      const run = await dashboardScenario(page, { origin, operator, createUser: true,
        user: { email: 'dashboard@example.test', password: randomUUID() }, name: 'Dashboard smoke', verifyLayout: true });
      const { rows: [row] } = await pool.query('SELECT status, workflow_id FROM executions WHERE id=$1', [run.execution]);
      assert.deepEqual(row, { status: 'success', workflow_id: run.workflow });
      assert.equal((await pool.query('SELECT count(*)::int AS count FROM api_idempotency')).rows[0].count, 1);
    } finally {
      try { await browser?.close(); } finally { await group.close(); }
    }
  })
);
