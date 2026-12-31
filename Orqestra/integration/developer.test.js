const assert = require('node:assert/strict');
const { randomBytes, randomUUID } = require('node:crypto');
const { spawn } = require('node:child_process');
const { mkdtemp, readFile, readdir, rm, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { isAbsolute, join, relative, resolve } = require('node:path');
const { test } = require('node:test');
const { withDatabase } = require('./environment');
const { runMigrations } = require('../src/config/migrations');
const { allocatePorts, services, waitFor } = require('./process-fixtures');
const { OrqestraClient } = require('../sdk');

test('developer endpoints preserve ownership and snapshots, and the CLI works against the real API', { timeout: 85000 }, () =>
  withDatabase('developer', async (pool, databaseUrl) => {
    await runMigrations(pool, { apply: true });
    const [port] = await allocatePorts(1);
    const operator = randomBytes(32).toString('hex');
    const origin = 'http://127.0.0.1:' + port;
    const redisPort = Number(process.env.ORQESTRA_TEST_REDIS_PORT);
    assert.ok(redisPort > 1024 && ![6379, 6380].includes(redisPort));
    const group = services({ ...process.env, PORT: String(port), DATABASE_URL: databaseUrl, DASHBOARD_ENABLED: 'false',
      REDIS_HOST: '127.0.0.1', REDIS_PORT: String(redisPort), REDIS_PASSWORD: process.env.ORQESTRA_TEST_REDIS_PASSWORD,
      REDIS_PREFIX: 'developer-' + process.env.ORQESTRA_TEST_ID, OPS_TOKEN: operator, OPS_RECOVERY_ENABLED: 'false' });
    const tempRoot = resolve(tmpdir());
    const localProfile = await mkdtemp(join(tempRoot, 'orqestra-cli-test-'));
    const localRelative = relative(tempRoot, resolve(localProfile));
    assert.ok(!isAbsolute(localRelative) && /^orqestra-cli-test-[A-Za-z0-9]+$/.test(localRelative));
    const password = randomUUID();
    const credentials = name => ({ email: name + '@developer.example.test', password });
    async function api(route, status, { method = 'GET', token, data, key, revision } = {}) {
      const response = await fetch(origin + route, { method, signal: AbortSignal.timeout(7000),
        headers: { ...(data ? { 'content-type': 'application/json' } : {}), ...(token ? { authorization: 'Bearer ' + token } : {}),
          ...(key ? { 'idempotency-key': key } : {}), ...(revision ? { 'if-workflow-revision': revision } : {}) },
        body: data ? JSON.stringify(data) : undefined });
      assert.equal(response.status, status, method + ' ' + route);
      return response.headers.get('content-type')?.includes('yaml') ? response.text() : response.json();
    }
    function cli(args, { token = '', input, expected = 0 } = {}) {
      return new Promise((resolve, reject) => {
        const child = spawn(process.execPath, [join(__dirname, '../cli/index.js'), '--api', origin, '--json', ...args], {
          windowsHide: true, env: { ...process.env, ORQESTRA_TOKEN: token, LOCALAPPDATA: localProfile }, timeout: 15000
        });
        let out = '', err = '';
        child.stdout.setEncoding('utf8').on('data', data => { out += data; });
        child.stderr.setEncoding('utf8').on('data', data => { err += data; });
        child.on('error', reject);
        child.on('close', code => {
          try {
            assert.equal(code, expected, 'CLI exit for ' + args.slice(0, 2).join(' '));
            assert.ok(!out.includes(password) && !err.includes(password));
            if (token) assert.ok(!out.includes(token) && !err.includes(token));
            resolve(out);
          } catch (error) { reject(error); }
        });
        child.stdin.end(input);
      });
    }
    group.start('server.js');
    try {
      await waitFor(() => fetch(origin + '/ready').then(r => r.ok, () => false), 'isolated developer API');
      const owner = await api('/auth/signup', 200, { method: 'POST', data: credentials('owner') });
      const other = await api('/auth/signup', 200, { method: 'POST', data: credentials('other') });
      const token = owner.token;
      const spec = { name: 'portable fixture', trigger_type: 'manual',
        config: { steps: [{ id: 'message', type: 'log', message: 'before' }, { id: 'summary', type: 'collect', depends_on: ['message'] }] } };
      const doc = { format: 'yaml', document: 'apiVersion: orqestra/v1\nkind: Workflow\nspec:\n  name: portable fixture\n  trigger_type: manual\n  config:\n    steps:\n      - id: message\n        type: log\n        message: before\n      - id: summary\n        type: collect\n        depends_on: [message]\n' };
      assert.deepEqual((await api('/workflows/validate-document', 200, { method: 'POST', token, data: doc })).spec, spec);
      const workflow = await api('/workflows/import', 200, { method: 'POST', token, data: doc });
      await api('/workflows/' + workflow.id + '/export', 404, { token: other.token });
      const layout = [{ id: 'message', x: 216, y: -44 }];
      const placed = { ...spec, config: { ...spec.config, editor_layout: layout } };
      await api('/workflows/' + workflow.id, 404, { token: other.token, method: 'PUT', data: placed });
      await api('/workflows/' + workflow.id, 404, { token: other.token });
      await api('/workflows/' + workflow.id, 200, { token, method: 'PUT', data: placed });
      assert.deepEqual((await api('/workflows/' + workflow.id, 200, { token })).config.editor_layout, layout);
      assert.deepEqual((await api('/workflows/' + workflow.id + '/export', 200, { token })).spec.config.editor_layout, layout);
      await api('/executions', 401);
      const key = randomUUID();
      const receipt = await api('/executions/' + workflow.id + '/trigger', 202, { method: 'POST', token, key });
      const updated = { ...spec, name: 'Edited', config: { steps: [{ id: 'message', type: 'log', message: 'after' }] } };
      await api('/workflows/' + workflow.id, 200, { method: 'PUT', token, data: updated });
      const replay = await api('/executions/' + workflow.id + '/trigger', 202, { method: 'POST', token, key });
      assert.equal(replay.execution_id, receipt.execution_id);
      const { rows: [row] } = await pool.query('SELECT workflow_snapshot FROM executions WHERE id=$1', [receipt.execution_id]);
      assert.deepEqual(row.workflow_snapshot, spec.config);
      assert.equal((await api('/executions/overview', 200, { token })).unfinished, 1);
      assert.equal((await api('/executions/overview', 200, { token: other.token })).executions, 0);
      assert.deepEqual((await api('/executions?workflow_id=' + workflow.id, 200, { token: other.token })).executions, []);
      const history = await api('/executions?limit=1', 200, { token });
      assert.equal(history.executions[0].id, receipt.execution_id);
      assert.equal(history.next_before, null);
      assert.equal((await api('/executions?status=pending&q=Edited', 200, { token })).executions[0].id, receipt.execution_id);
      assert.equal((await api('/executions?status=pending&q=Edited', 200, { token: other.token })).executions.length, 0);
      const detail = await api('/executions/' + receipt.execution_id, 200, { token });
      assert.equal(detail.snapshot[1].id, 'summary');
      assert.equal(Object.hasOwn(detail.snapshot[0], 'message'), false);
      assert.equal(detail.execution.workflow_revision_number, 2);
      const sdk = new OrqestraClient({ origin, token });
      const otherSdk = new OrqestraClient({ origin, token: other.token });
      assert.equal((await sdk.getWorkflow(workflow.id)).name, 'Edited');
      assert.equal((await sdk.triggerWorkflow(workflow.id, { idempotencyKey: key })).execution_id, receipt.execution_id);
      assert.equal((await sdk.getExecution(receipt.execution_id)).execution.id, receipt.execution_id);
      await assert.rejects(otherSdk.getExecution(receipt.execution_id), { name: 'OrqestraApiError', status: 404 });
      await api('/ops/status', 401, { token });
      await api('/ops/status', 200, { token: operator });
      assert.equal((await api('/openapi.json', 200)).openapi, '3.1.0');

      const cron = { ...spec, trigger_type: 'cron', cron_expression: '0 10 * * *', schedule_enabled: false };
      const paused = await api('/workflows/' + workflow.id, 200, { token, method: 'PUT', data: cron });
      assert.equal(paused.next_run_at, null);
      const enabled = await api('/workflows/' + workflow.id, 200, { token, method: 'PUT', data: { ...cron, schedule_enabled: true } });
      assert.ok(enabled.next_run_at);
      const renamed = await api('/workflows/' + workflow.id, 200, { token, method: 'PUT', data: { ...cron, schedule_enabled: true, name: 'Renamed' } });
      assert.equal(renamed.next_run_at, enabled.next_run_at);
      const yaml = await api('/workflows/' + workflow.id + '/export?format=yaml', 200, { token });
      assert.match(yaml, /schedule_enabled: true/);
      const route = '/workflows/' + workflow.id;
      assert.match(renamed.revision, /^[a-f0-9]{64}$/);
      await api(route, 404, { method: 'PUT', token: other.token, data: cron, revision: renamed.revision });
      await api(route, 400, { method: 'PUT', token, data: cron, revision: 'invalid' });
      const candidates = ['Concurrent alpha', 'Concurrent beta'].map(name => fetch(origin + route, {
        method: 'PUT', signal: AbortSignal.timeout(7000), body: JSON.stringify({ ...cron, name }),
        headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token, 'if-workflow-revision': renamed.revision }
      }));
      const responses = await Promise.all(candidates);
      assert.deepEqual(responses.map(response => response.status).sort(), [200, 412]);
      const winner = await responses.find(response => response.ok).json();
      assert.equal((await api(route, 200, { token })).revision, winner.revision);
      await api(route, 412, { method: 'PUT', token, data: cron, revision: renamed.revision });

      const revisions = route + '/revisions';
      const restore = number => revisions + '/' + number + '/restore';
      await api(revisions, 404, { token: other.token });
      await api(revisions + '/1', 404, { token: other.token });
      await api(restore(1), 404, { token: other.token, method: 'POST', revision: winner.revision });
      await api(restore(1), 428, { token, method: 'POST' });
      await api(restore(1), 412, { token, method: 'POST', revision: renamed.revision });
      const firstRevision = await api(revisions + '/1', 200, { token });
      assert.equal(firstRevision.source, 'created');
      const page = await api(revisions + '?limit=2', 200, { token });
      assert.equal(page.revisions[0].number, winner.revision_number);
      assert.equal(page.revisions[1].number, page.next_before);
      assert.equal((await api(revisions + '?before=' + page.next_before, 200, { token })).revisions[0].number,
        page.next_before - 1);

      const attempts = await Promise.all([1, enabled.revision_number].map(number => fetch(origin + restore(number), {
        method: 'POST', signal: AbortSignal.timeout(7000),
        headers: { authorization: 'Bearer ' + token, 'if-workflow-revision': winner.revision }
      })));
      assert.deepEqual(attempts.map(response => response.status).sort(), [200, 412]);
      const restored = await attempts.find(response => response.ok).json();
      assert.equal(restored.revision_number, winner.revision_number + 1);
      assert.equal(restored.next_run_at, null);
      assert.deepEqual(await api(revisions + '/1', 200, { token }), firstRevision);
      const restoration = await api(revisions + '/' + restored.revision_number, 200, { token });
      assert.equal(restoration.source, 'restored');
      assert.ok([1, enabled.revision_number].includes(restoration.restored_from));
      const cliRevisions = JSON.parse(await cli(['workflow', 'revisions', String(workflow.id)], { token }));
      assert.equal(cliRevisions.revisions[0].number, restored.revision_number);
      await pool.query('ALTER TABLE workflow_revisions ADD CONSTRAINT reject_future_fixture CHECK (number <= ' + restored.revision_number + ')');
      try {
        await api(restore(1), 500, { token, method: 'POST', revision: restored.revision });
        assert.equal((await api(route, 200, { token })).revision, restored.revision);
      } finally {
        await pool.query('ALTER TABLE workflow_revisions DROP CONSTRAINT reject_future_fixture');
      }

      const inputSpec = { name: 'Parameters fixture', trigger_type: 'manual', config: { steps: [
        { id: 'parameters', type: 'workflow-inputs' },
        { id: 'result', type: 'select-fields', fields: ['region', 'days'], depends_on: ['parameters'] }
      ], inputs: [{ name: 'region', type: 'string', required: true }, { name: 'days', type: 'integer', default: 7 }] } };
      const withInputs = await api('/workflows', 200, { method: 'POST', token, data: inputSpec });
      const inputRoute = '/executions/' + withInputs.id + '/trigger';
      const inputKey = randomUUID();
      await api(inputRoute, 400, { method: 'POST', token, key: inputKey });
      const runOptions = { method: 'POST', token, key: inputKey, data: { inputs: { region: 'west' } } };
      await api(inputRoute, 404, { ...runOptions, token: other.token });
      const receiptWithInputs = await api(inputRoute, 202, runOptions);
      await api('/workflows/' + withInputs.id, 200, { method: 'PUT', token, revision: withInputs.revision,
        data: { ...inputSpec, config: { ...inputSpec.config, inputs: [{ name: 'region', type: 'string', required: true },
          { name: 'days', type: 'integer', default: 30 }] } } });
      assert.deepEqual(await api(inputRoute, 202, runOptions), receiptWithInputs);
      await api(inputRoute, 409, { ...runOptions, data: { inputs: { region: 'east' } } });
      const { rows: [inputExecution] } = await pool.query('SELECT workflow_snapshot FROM executions WHERE id=$1', [receiptWithInputs.execution_id]);
      assert.deepEqual(inputExecution.workflow_snapshot.accepted_inputs, { region: 'west', days: 7 });
      const detailWithInputs = await api('/executions/' + receiptWithInputs.execution_id, 200, { token });
      assert.doesNotMatch(JSON.stringify(detailWithInputs), /accepted_inputs|west/);
      await api('/workflows/validate', 400, { method: 'POST', token, data: { ...spec, config: { steps: [
        { id: 'a', type: 'log', depends_on: ['b'] }, { id: 'b', type: 'log', depends_on: ['a'] }
      ] } } });

      assert.equal(JSON.parse(await cli(['health'])).status, 'ready');
      assert.equal(JSON.parse(await cli(['execution', 'status', String(receipt.execution_id)], { token })).execution.id, receipt.execution_id);
      assert.equal(JSON.parse(await cli(['workflow', 'run', String(workflow.id), '--key', key], { token })).execution_id, receipt.execution_id);
      await cli(['workflow', 'inspect', String(workflow.id)], { token: other.token, expected: 4 });
      const syncId = String(withInputs.id);
      const syncFile = join(localProfile, 'workflow.json');
      const writeDraft = config => writeFile(syncFile, JSON.stringify({
        apiVersion: 'orqestra/v1', kind: 'Workflow', spec: { ...inputSpec, name: 'Synced locally', config }
      }));
      const sync = (args, options) => cli(['workflow', 'sync', syncId, syncFile, ...args], options);
      await writeDraft(inputSpec.config);
      const preview = JSON.parse(await sync([], { token }));
      assert.equal(preview.result, 'preview');
      await sync([], { token: other.token, expected: 4 });
      await sync(['--apply', '--revision', withInputs.revision], { token, expected: 1 });
      assert.equal((await sdk.getWorkflow(syncId)).name, inputSpec.name);
      const apply = ['--apply', '--revision', preview.revision];
      const synced = JSON.parse(await sync(apply, { token }));
      assert.equal(synced.result, 'applied');
      assert.equal(synced.revision_number, preview.revision_number + 1);
      await sync(apply, { token, expected: 1 });
      assert.equal(JSON.parse(await sync(['--apply', '--revision', synced.revision], { token })).result, 'unchanged');
      await writeDraft({ ...inputSpec.config, steps: [inputSpec.config.steps[0]] });
      const deletion = JSON.parse(await sync([], { token }));
      assert.deepEqual(deletion.removed, ['result']);
      await sync(['--apply', '--revision', deletion.revision], { token, expected: 1 });
      assert.equal((await sdk.getWorkflow(syncId)).revision, synced.revision);
      if (process.platform === 'win32') {
        try {
          const result = JSON.parse(await cli(['auth', 'login', credentials('owner').email], { input: password + '\n' }));
          assert.equal(result.token, undefined);
          assert.equal(JSON.parse(await cli(['auth', 'status'])).user.id, owner.user.id);
          const dir = join(localProfile, 'Orqestra', 'sessions');
          const [file] = await readdir(dir);
          assert.match(file, /\.dpapi$/);
          assert.ok(!(await readFile(join(dir, file), 'utf8')).includes(token));
          await cli(['auth', 'logout']);
          await cli(['auth', 'status'], { expected: 3 });
        } catch (error) {
          throw new Error('Windows CLI credential storage integration failed', { cause: error });
        }
      }
    } finally {
      await group.close();
      await rm(localProfile, { recursive: true, force: true });
    }
  })
);
