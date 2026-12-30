const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes, randomUUID } = require('node:crypto');
const { withDatabase } = require('./environment');
const { runMigrations } = require('../src/config/migrations');
const { allocatePorts, services, waitFor } = require('./process-fixtures');
const { signature } = require('../src/modules/workflow/webhookSignature');
const { OrqestraClient } = require('../sdk');

test('machine keys, signed webhook delivery, branch checkpoints and credential isolation', { timeout: 90000 }, () =>
  withDatabase('integrations', async (pool, databaseUrl) => {
    await runMigrations(pool, { apply: true });
    const [port, alternate, workerHealth] = await allocatePorts(3);
    const origin = 'http://127.0.0.1:' + port;
    const alternateOrigin = 'http://127.0.0.1:' + alternate;
    const group = services({ ...process.env, PORT: String(port), DATABASE_URL: databaseUrl, DASHBOARD_ENABLED: 'false',
      REDIS_PREFIX: 'developer-integrations-' + process.env.ORQESTRA_TEST_ID,
      EXECUTION_DAILY_QUOTA: '2', WEBHOOKS_ENABLED: 'true', CREDENTIAL_ENCRYPTION_KEY: randomBytes(32).toString('hex'),
      API_RATE_IP_MAX: '600', API_RATE_USER_MAX: '600', API_RATE_TRIGGER_REQUEST_MAX: '600',
      HTTP_ALLOWED_ORIGINS: 'https://api.example.test' });
    async function request(path, status, { method = 'GET', token, data, raw, headers, base = origin } = {}) {
      const res = await fetch(base + path, { method, headers: {
        ...(token && { authorization: 'Bearer ' + token }),
        ...((data !== undefined || raw !== undefined) && { 'content-type': 'application/json' }), ...headers
      }, body: raw ?? (data === undefined ? undefined : JSON.stringify(data)), signal: AbortSignal.timeout(10000) });
      assert.equal(res.status, status, method + ' ' + path);
      return res.status === 204 ? null : res.json();
    }
    const credentials = prefix => ({ email: prefix + '@integrations.example.test', password: randomUUID() });
    const signUp = async prefix => (await request('/auth/signup', 200, { method: 'POST', data: credentials(prefix) })).token;
    group.start('server.js');
    group.start('server.js', { PORT: String(alternate) });
    group.start('queue/outboxDispatcher.js');
    const worker = group.start('workers/executionWorker.js', { WORKER_HEALTH_PORT: String(workerHealth) });
    try {
      for (const base of [origin, alternateOrigin]) {
        await waitFor(() => fetch(base + '/ready').then(res => res.ok, () => false), 'disposable API readiness');
      }
      group.assertRunning(worker);
      const owner = await signUp('owner');
      const stranger = await signUp('stranger');
      const spec = { name: 'Orders', trigger_type: 'manual', config: {
        inputs: [{ name: 'amount', type: 'integer', required: true }],
        steps: [{ id: 'input', type: 'workflow-inputs' },
          { id: 'size', type: 'branch', depends_on: ['input'], condition: { field: 'amount', operator: 'greater-than', value: 10 } },
          { id: 'small', type: 'log', message: 'small order', depends_on: ['size'], when: { branch: 'size', path: 'else' } },
          { id: 'large', type: 'log', message: 'large order', depends_on: ['size'], when: { branch: 'size', path: 'then' } },
          { id: 'join', type: 'collect', depends_on: ['small', 'large'], join: 'any-selected' }]
      } };
      const workflow = await request('/workflows', 200, { method: 'POST', data: spec, token: owner });
      const otherWorkflow = await request('/workflows', 200, { method: 'POST', data: spec, token: stranger });
      const keyData = { name: 'Order backend', workflow_id: workflow.id, expires_in_days: 7,
        scopes: ['execution:trigger', 'execution:read'] };
      await request('/api-keys', 404, { method: 'POST', data: keyData, token: stranger });
      const key = await request('/api-keys', 201, { method: 'POST', data: keyData, token: owner });
      await request('/api-keys', 401, { token: key.key });
      await request('/workflows/' + workflow.id, 403, { token: key.key });
      await request('/executions/' + otherWorkflow.id + '/trigger', 404, { method: 'POST', token: key.key });
      await request('/executions/' + workflow.id + '/trigger', 401, { method: 'POST', token: key.key + 'x' });
      const sdk = new OrqestraClient({ origin, apiKey: key.key });
      const sdkRun = await sdk.triggerWorkflow(workflow.id, { idempotencyKey: 'order-application-1', inputs: { amount: 25 } });
      const hook = await request('/workflows/' + workflow.id + '/webhook', 200, { method: 'PUT', token: owner });
      const path = '/hooks/' + hook.id;
      function deliver(status, { base = origin, secret = hook.secret, timestamp = String(Math.floor(Date.now() / 1000)),
        delivery = 'orders-fixture-1', raw = '{"inputs":{"amount":5}}', wire = raw } = {}) {
        return request(path, status, { method: 'POST', raw: wire, base, headers: {
          'x-orqestra-timestamp': timestamp, 'x-orqestra-delivery': delivery,
          'x-orqestra-signature': 'v1=' + signature(secret, timestamp, delivery, Buffer.from(raw)).toString('hex')
        } });
      }
      await deliver(401, { timestamp: '1780000000' });
      await deliver(401, { wire: '{"inputs":{"amount":6}}' });
      await deliver(400, { raw: '{"inputs":{"amount":"wrong type"}}' });
      const [first, second] = await Promise.all([deliver(202), deliver(202, { base: alternateOrigin })]);
      assert.equal(first.execution_id, second.execution_id);
      await deliver(409, { raw: '{"inputs":{"amount":6}}' });
      await deliver(429, { delivery: 'over-quota' });
      const deliveries = '/workflows/' + workflow.id + '/webhook/deliveries';
      const { deliveries: evidence } = await request(deliveries, 200, { token: owner });
      assert.ok(['stale_signature', 'invalid_signature', 'invalid_payload', 'accepted', 'duplicate', 'delivery_conflict', 'daily_quota']
        .every(result => evidence.some(row => row.result === result)));
      assert.ok(evidence.every(row => Object.keys(row).every(key => ['event_id','recorded_at','result','execution_id'].includes(key))));
      assert.equal((await request(deliveries + '?result=duplicate', 200, { token: owner })).deliveries[0].execution_id, first.execution_id);
      assert.deepEqual(await request(deliveries, 200, { token: stranger }), { deliveries: [] });
      assert.equal((await request('/executions/usage', 200, { token: owner })).accepted, 2);
      for (let offset = 0; offset < 132; offset += 6) {
        const replays = await Promise.all(Array.from({ length: 6 }, () => deliver(202)));
        assert.ok(replays.every(replay => replay.execution_id === first.execution_id));
      }
      assert.equal((await pool.query('SELECT count(*)::int AS n FROM webhook_diagnostics')).rows[0].n, 128);
      await pool.query("UPDATE webhook_diagnostics SET recorded_at=statement_timestamp()-interval '15 days'");
      assert.deepEqual(await request(deliveries, 200, { token: owner }), { deliveries: [] });
      const rotated = await request('/workflows/' + workflow.id + '/webhook', 200, { method: 'PUT', token: owner });
      assert.equal(rotated.id, hook.id);
      await deliver(401);
      assert.equal((await deliver(202, { secret: rotated.secret })).execution_id, first.execution_id);
      await request('/workflows/' + workflow.id + '/webhook', 204, { method: 'DELETE', token: owner });
      await deliver(401, { secret: rotated.secret });

      for (const [id, path, skipped] of [[sdkRun.execution_id, 'then', 'small'], [first.execution_id, 'else', 'large']]) {
        const details = await waitFor(async () => {
          const row = await sdk.getExecution(id);
          return row.execution.status === 'success' && row;
        }, 'selected branch and join checkpoint', 12000, 500);
        const steps = Object.fromEntries(details.steps.map(step => [step.step_id, step]));
        assert.deepEqual(steps.size.output, { selected: path });
        assert.equal(steps[skipped].status, 'skipped');
        assert.deepEqual(steps[skipped].output, { reason: 'branch_not_selected' });
        assert.equal(steps.join.status, 'success');
        assert.ok(!Object.hasOwn(steps.join.output, skipped));
      }
      assert.equal((await pool.query('SELECT count(*)::int AS total FROM executions')).rows[0].total, 2);
      const listing = await request('/api-keys', 200, { token: owner });
      assert.ok(listing.keys[0].last_used_at);
      assert.ok(!Object.hasOwn(listing.keys[0], 'key') && !Object.hasOwn(listing.keys[0], 'key_digest'));
      await request('/api-keys/' + key.id, 404, { method: 'DELETE', token: stranger });
      const expiring = await request('/api-keys', 201, { method: 'POST', data: keyData, token: owner });
      await pool.query("UPDATE developer_api_keys SET expires_at = statement_timestamp() - interval '1 minute' WHERE id=$1", [expiring.id]);
      await request('/executions/' + first.execution_id, 401, { token: expiring.key });
      await request('/api-keys/' + key.id, 204, { method: 'DELETE', token: owner });
      await request('/executions/' + first.execution_id, 401, { token: key.key });

      const value = randomBytes(24).toString('base64url');
      const data = { name: 'Mock integration', origin: 'https://api.example.test', value };
      const vault = await request('/credentials', 201, { method: 'POST', data, token: owner });
      assert.ok(!Object.hasOwn(vault, 'value') && !Object.hasOwn(vault, 'ciphertext'));
      const stored = (await pool.query('SELECT ciphertext FROM workflow_credentials WHERE id=$1', [vault.id])).rows[0];
      assert.ok(!stored.ciphertext.includes(Buffer.from(value)));
      assert.deepEqual(await request('/credentials', 200, { token: stranger }), { credentials: [] });
      await request('/credentials/' + vault.id, 404, { method: 'PUT', data, token: stranger });
      const replacement = await request('/credentials/' + vault.id, 200, {
        method: 'PUT', data: { ...data, value: randomBytes(24).toString('base64url') }, token: owner
      });
      assert.equal(replacement.version, 2);
      await request('/credentials/' + vault.id, 204, { method: 'DELETE', token: owner });
      assert.ok((await request('/credentials', 200, { token: owner })).credentials[0].revoked_at);
    } finally {
      await group.close();
    }
  }));
