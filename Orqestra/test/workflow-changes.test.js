const assert = require('node:assert/strict');
const test = require('node:test');
const { workflowRevision, readExpectedRevision } = require('../src/modules/workflow/workflowRevision');
const { readTriggerInputs, resolveInputs } = require('../src/modules/workflow/workflowInputs');
const { describeManualRequest } = require('../src/modules/execution/manualIdempotency');
const { validateDefinition } = require('../src/modules/workflow/workflowDefinition');
const registry = require('../src/engine/actionRegistry');

test('the revision covers editable content and ignores scheduler progress and object key order', () => {
  const row = { id: 1, name: 'fixture', trigger_type: 'cron', cron_expression: '* * * * *', next_run_at: 'before',
    config: { steps: [{ id: 'log', type: 'log' }] } };
  const revision = workflowRevision(row);
  assert.equal(workflowRevision({ ...row, next_run_at: 'after', config: { steps: [{ type: 'log', id: 'log' }] } }), revision);
  assert.notEqual(workflowRevision({ ...row, next_run_at: null }), revision);
  assert.notEqual(workflowRevision({ ...row, id: 2 }), revision);
  assert.notEqual(workflowRevision({ ...row, revision_number: 1 }), workflowRevision({ ...row, revision_number: 3 }));
  assert.notEqual(workflowRevision({ ...row, config: { ...row.config, editor_layout: [{ id: 'log', x: 2, y: 6 }] } }), revision);
  assert.equal(readExpectedRevision(revision), revision);
  assert.throws(() => readExpectedRevision(revision + ',' + revision), { statusCode: 400 });
});

test('rename-fields projects own keys into distinct safe names and matches its public simulation', async () => {
  const { simulationPlan } = await import('../web/src/simulation.mjs');
  const { templateById } = await import('../web/src/catalog.mjs');
  const { steps } = templateById('renaming');
  const step = steps[1];
  const input = Object.assign(Object.create({ region: 'inherited' }), { message: 'Report ready' });
  const result = await registry.getAction(step.type)(step, { dependencyOutputs: { 'make-report': input } });
  assert.deepEqual(result, { values: { summary: 'Report ready' }, missing: ['region'] });
  assert.deepEqual(simulationPlan(steps).at(-1).output, result);
  for (const mapping of [[{ from:'message', to:'__proto__' }],
    [{ from:'message', to:'same' }, { from:'region', to:'same' }]]) {
    assert.throws(() => registry.validateAction({ ...step, mapping }), /unique field mappings/);
  }
});

test('change previews separate layout, action and dependency changes without including values', async () => {
  const { workflowChanges } = await import('../web/src/workflow-changes.mjs');
  const saved = { name: 'fixture', trigger_type: 'manual', config: { steps:
    [{ id: 'log', type: 'log', message: 'original' }, { id: 'remove', type: 'log' }] } };
  const draft = { ...saved, config: { steps: [{ id: 'log', type: 'log', depends_on: ['add'], message: 'private-value' },
    { id: 'add', type: 'log' }], editor_layout: [{ id: 'log', x: 12, y: 12 }] } };
  assert.deepEqual(workflowChanges(saved, draft).map(change => change.kind), ['Removed', 'Configuration', 'Dependencies', 'Added', 'Layout']);
  assert.doesNotMatch(JSON.stringify(workflowChanges(saved, draft)), /private-value|original/);
  assert.deepEqual(workflowChanges(saved, saved), []);
});

test('manual inputs are bounded, typed, owner data and captured by the deterministic reader', async () => {
  const config = { steps: [{ id: 'inputs', type: 'workflow-inputs' }], inputs: [
    { name: 'region', type: 'string', required: true, description: 'A reporting region' }, { name: 'days', type: 'integer', default: 7 },
    { name: 'enabled', type: 'boolean', default: false }
  ] };
  const spec = { name: 'report', trigger_type: 'manual', config };
  assert.equal(validateDefinition(spec).config, config);
  assert.throws(() => validateDefinition({ ...spec, config: { ...config, inputs: [
    { ...config.inputs[0], description: 'x'.repeat(181) }
  ] } }), { statusCode: 400 });
  assert.throws(() => validateDefinition({ ...spec, trigger_type: 'cron' }), { statusCode: 400 });
  assert.throws(() => validateDefinition({ ...spec, config: { ...config, accepted_inputs: {} } }), { statusCode: 400 });
  assert.throws(() => resolveInputs(config, 'manual', {}), { statusCode: 400 });
  assert.throws(() => resolveInputs(config, 'manual', { region: 'west', days: '3' }), { statusCode: 400 });
  for (const body of [null, { inputs: [] }, { inputs: { nested: {} } }, { inputs: { deep: 'a'.repeat(1025) } },
    JSON.parse('{"inputs":{"__proto__":"value"}}'), { inputs: { invalid: 1.5 } }]) {
    assert.throws(() => readTriggerInputs(body, true), { statusCode: 400 });
  }
  const accepted = resolveInputs(config, 'manual', readTriggerInputs({ inputs: { region: 'west' } }, true));
  const output = await registry.getAction('workflow-inputs')(config.steps[0], { acceptedInputs: accepted });
  assert.deepEqual(output, { region: 'west', days: 7, enabled: false });
  assert.notEqual(output, accepted);
  await assert.rejects(registry.getAction('workflow-inputs')(config.steps[0]), /missing/);
});

test('the public parameter example projects fixture inputs through the declared dependency', async () => {
  const { templateById } = await import('../web/src/catalog.mjs');
  const { simulationPlan } = await import('../web/src/simulation.mjs');
  const report = templateById('typed-report');
  const result = simulationPlan(report.steps, 'success', report.demoInputs).at(-1);
  assert.deepEqual(result.output, { values: { region: 'west', days: 7 }, missing: [] });
});

test('supplied input order preserves idempotency and changing a value conflicts', () => {
  const fingerprint = inputs => describeManualRequest(12, 'request-id', inputs).fingerprint;
  assert.deepEqual(fingerprint(undefined), fingerprint({}));
  assert.deepEqual(fingerprint({ days: 7, region: 'west' }), fingerprint({ region: 'west', days: 7 }));
  assert.notDeepEqual(fingerprint({ region: 'west' }), fingerprint({ region: 'west', days: 7 }));
  assert.notDeepEqual(fingerprint({ days: 7 }), fingerprint({ days: 8 }));
});
