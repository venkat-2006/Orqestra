const assert = require('node:assert/strict');
const { test } = require('node:test');
const { parseWorkflow } = require('../src/portability/workflowDocument');

test('public simulations preserve dependency ordering and do not create an execution for a receipt replay', async () => {
  const { catalog } = await import('../web/src/catalog.mjs');
  const { connectDependency, simulationPlan, simulatedRequest } = await import('../web/src/simulation.mjs');
  const { steps } = catalog[0];
  const events = simulationPlan(steps);
  const event = (id, state) => events.find(item => item.id === id && item.state === state);
  assert.equal(event('fetch-events', 'running').time, event('fetch-usage', 'running').time);
  assert.ok(event('merge-results', 'running').time > event('fetch-usage', 'success').time);
  assert.throws(() => connectDependency(steps, 'merge-results', 'fetch-events'), /cycle/i);
  const transient = simulationPlan(steps, 'transient');
  assert.equal(transient.filter(item => item.id === 'fetch-events' && item.state === 'running').length, 2);
  const failed = simulationPlan(steps, 'permanent');
  assert.equal(failed.find(item => item.id === 'merge-results').state, 'skipped');
  assert.equal(failed.find(item => item.id === 'fetch-usage' && item.state === 'success').state, 'success');
  const receipts = new Map();
  const first = simulatedRequest(receipts, 'one', 'workflow');
  assert.equal(simulatedRequest(receipts, 'one', 'workflow').execution_id, first.execution_id);
  assert.equal(simulatedRequest(receipts, 'one', 'different').status, 409);
  assert.equal(receipts.size, 1);
});

test('all gallery templates validate against the portable workflow parser', async () => {
  const { catalog, workflowDocument } = await import('../web/src/catalog.mjs');
  const YAML = require('yaml');
  for (const template of catalog) {
    const portable = workflowDocument(template);
    const spec = parseWorkflow(JSON.stringify(portable), 'json');
    assert.deepEqual(parseWorkflow(YAML.stringify(portable), 'yaml'), spec);
    assert.equal(spec.name, template.name);
    if (spec.trigger_type === 'cron') assert.equal(spec.schedule_enabled, false);
  }
});

test('select-fields is deterministic, own-property only and validated by both authoring paths', async () => {
  const registry = require('../src/engine/actionRegistry');
  const { templateById, workflowDocument } = await import('../web/src/catalog.mjs');
  const { simulationPlan } = await import('../web/src/simulation.mjs');
  const fixture = templateById('projection');
  const spec = parseWorkflow(JSON.stringify(workflowDocument(fixture)), 'json');
  const step = spec.config.steps[1];
  const executor = registry.getAction('select-fields');
  const input = Object.create({ region:'inherited' });
  input.message = 'Report ready';
  const result = await executor(step,{dependencyOutputs:{'make-report':input}});
  assert.deepEqual(result,{values:{message:'Report ready'},missing:['region']});
  assert.deepEqual(simulationPlan(fixture.steps).at(-1).output,result);
  for (const settings of [{fields:['__proto__']},{fields:['constructor']},{fields:['region','region']},{depends_on:[]}]) {
    assert.throws(()=>registry.validateAction({...step,...settings}),/requires one dependency/);
  }
  assert.deepEqual(await executor(step,{dependencyOutputs:{'make-report':'primitive'}}),
    {values:{},missing:['message','region']});
});
