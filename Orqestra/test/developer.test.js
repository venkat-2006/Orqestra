const assert = require('node:assert/strict');
const { test } = require('node:test');
const { originOf, idOf } = require('../cli/client');
const { parseWorkflow, serializeWorkflow } = require('../src/portability/workflowDocument');
const actions = require('../src/engine/actionRegistry');

const spec = { name: 'fixture', trigger_type: 'manual', config: { steps: [{ id: 'a', type: 'log' }] } };

test('CLI accepts only safe origins and exact PostgreSQL IDs', () => {
  assert.equal(originOf('http://127.0.0.1:3001'), 'http://127.0.0.1:3001');
  assert.equal(originOf('https://example.test/'), 'https://example.test');
  for (const url of ['http://example.test', 'https://user@example.test', 'https://example.test/path', 'https://example.test#x']) {
    assert.throws(() => originOf(url));
  }
  assert.equal(idOf('2147483647'), 2147483647);
  for (const id of ['1e2', '-2', '1/ops', '2147483648']) assert.throws(() => idOf(id));
});

test('portable JSON and YAML round-trip with no record IDs, dates, or aliases', () => {
  for (const format of ['json', 'yaml']) {
    const document = serializeWorkflow({ ...spec, id: 100, created_at: new Date() }, format);
    assert.deepEqual(parseWorkflow(document, format), spec);
    assert.doesNotMatch(document, /created_at/);
  }
  assert.throws(() => parseWorkflow('apiVersion: x\napiVersion: y', 'yaml'), /syntax/);
  assert.throws(() => parseWorkflow('a: &ref test\nb: *ref', 'yaml'), /syntax/);
  assert.throws(() => parseWorkflow('{"apiVersion":"v1","apiVersion":"v2"}', 'json'), /syntax/);
  assert.throws(() => parseWorkflow('a: '.padEnd(262145), 'yaml'), /256 KiB/);
});

test('action registry validates authoring, isolates local handlers and keeps legacy workers callable', async () => {
  assert.deepEqual(actions.listActions(), ['log', 'http', 'collect', 'select-fields', 'rename-fields', 'branch', 'workflow-inputs']);
  assert.equal(actions.getAction('validateAction'), undefined);
  assert.equal(typeof actions.getAction('slow'), 'function');
  assert.throws(() => actions.validateAction({ type: 'slow' }));
  assert.throws(() => actions.validateAction({ type: 'http', url: 'http://127.0.0.1' }));
  assert.throws(() => actions.validateAction({ type: 'log', message: {} }));
  assert.throws(() => actions.validateAction({ type: 'collect' }));
  const collect = { type: 'collect', depends_on: ['a'] };
  const inputs = { a: { successful: true } };
  const output = await actions.getAction('collect')(collect, { dependencyOutputs: inputs });
  assert.deepEqual(output, inputs);
  output.a.successful = false;
  assert.equal(inputs.a.successful, true);
});

test('editor validates dependency layers and rewrites edges on rename or removal', async () => {
  const { arrange, renameStep, deleteStep } = await import('../web/src/graph.mjs');
  const steps = [{ id: 'join', depends_on: ['a', 'b'] }, { id: 'a' }, { id: 'b' }];
  assert.deepEqual(arrange(steps).map(layer => layer.map(step => step.id)), [['a', 'b'], ['join']]);
  assert.deepEqual(renameStep(steps, 'a', 'left')[0].depends_on, ['left', 'b']);
  assert.deepEqual(deleteStep(steps, 'a')[0].depends_on, ['b']);
  assert.throws(() => arrange([{ id: 'a', depends_on: ['b'] }, { id: 'b', depends_on: ['a'] }]), /cycle/);
  assert.throws(() => arrange([{ id: 'a', depends_on: ['missing'] }]), /Unknown dependency/);
});

test('dashboard reuses the persisted intent key after a failed request', async () => {
  const { runWorkflow } = await import('../web/src/client.mjs');
  const values = new Map();
  const storage = { getItem: k => values.get(k), setItem: (k, v) => values.set(k, v), removeItem: k => values.delete(k) };
  const keys = [];
  await assert.rejects(runWorkflow(1, 3, async (_, options) => {
    keys.push(options.key);
    throw new Error('Lost response');
  }, storage), /Lost response/);
  await runWorkflow(1, 3, async (_, options) => { keys.push(options.key); return { execution_id: 1 }; }, storage);
  assert.equal(keys[0], keys[1]);
  assert.equal(values.size, 0);
});
test('dashboard requests keep credentials on the current installation', async t => {
  const { request } = await import('../web/src/client.mjs');
  const origin = 'https://orqestra.example';
  Object.defineProperty(globalThis, 'location', { configurable: true, value: { origin } });
  t.after(() => { delete globalThis.location; });
  const transport = t.mock.method(globalThis, 'fetch', async () => new Response('{"ok":true}'));
  await assert.rejects(request('https://unrelated.example/api', { token: 'fixture' }), /this Orqestra instance/);
  await assert.rejects(request('//unrelated.example/api', { token: 'fixture' }), /this Orqestra instance/);
  assert.equal(transport.mock.callCount(), 0);
  assert.deepEqual(await request('/workflows?limit=1', { token: 'fixture' }), { ok: true });
  const [url, options] = transport.mock.calls[0].arguments;
  assert.equal(url, origin + '/workflows?limit=1');
  assert.equal(options.headers.Authorization, 'Bearer fixture');
  assert.equal(options.redirect, 'error');
});
