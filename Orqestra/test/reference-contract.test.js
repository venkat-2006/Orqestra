const { test } = require('node:test');
const assert = require('node:assert/strict');
const spec = require('../docs/openapi.json');
const { validateDefinition } = require('../src/modules/workflow/workflowDefinition');

test('workflow definitions are bounded by serialized UTF-8 bytes', () => {
  const spec = { name: 'Bounded fixture', trigger_type: 'manual', config: { steps: [], fixture: 'é'.repeat(131072) } };
  assert.throws(() => validateDefinition(spec), { statusCode: 413 });
});

test('OpenAPI operation identifiers, tags, bearer schemes and component references resolve', () => {
  assert.equal(spec.info.version, require('../package.json').version);
  const ids = new Set();
  const tags = new Set(spec.tags.map(tag => tag.name));
  for (const [route, methods] of Object.entries(spec.paths)) {
    for (const op of Object.values(methods)) {
      assert.match(op.operationId, /^[a-z][A-Za-z0-9]+$/);
      assert.ok(!ids.has(op.operationId));
      ids.add(op.operationId);
      assert.ok(op.tags.every(tag=>tags.has(tag)));
      assert.ok(op.description);
      for (const param of route.matchAll(/\{([^}]+)\}/g)) {
        assert.ok(op.parameters.some(item=>item.name===param[1] && item.in==='path' && item.required));
      }
      if (route.startsWith('/ops/')) assert.deepEqual(op.security,[{operator:[]}]);
    }
  }
  function visit(value) {
    if (!value || typeof value !== 'object') return;
    if (value.$ref) {
      assert.match(value.$ref,/^#\/components\//);
      assert.ok(value.$ref.slice(2).split('/').reduce((object,key)=>object?.[key],spec),value.$ref);
    }
    for (const child of Object.values(value)) visit(child);
  }
  visit(spec);
  assert.doesNotThrow(()=>validateDefinition(spec.components.schemas.WorkflowSpec.examples[0]));
});

test('layout coordinates must be finite, bounded and unique for existing steps', () => {
  const workflow = structuredClone(spec.components.schemas.WorkflowSpec.examples[0]);
  const point = workflow.config.editor_layout[0];
  assert.deepEqual(validateDefinition(workflow).config.editor_layout,workflow.config.editor_layout);
  for (const layout of [[{...point,x:Infinity}],[{...point,y:50001}],[{...point,x:'1'}],[{...point,id:'other'}],
    [point,point],[{...point,note:'only coordinates'}],null]) {
    workflow.config.editor_layout = layout;
    assert.throws(()=>validateDefinition(workflow),/Invalid workflow layout/);
  }
});

test('the reference restricts testing to its own origin and prompts before mutations', async () => {
  const { referenceFetch, requiresConfirmation } = await import('../web/src/reference-request.mjs');
  globalThis.location = new URL('http://127.0.0.1:3001/docs/api/');
  globalThis.window = { confirm:()=>false };
  assert.equal(requiresConfirmation('GET','/ready'),false);
  assert.equal(requiresConfirmation('POST','/workflows/validate-document'),false);
  assert.equal(requiresConfirmation('POST','/executions/42/trigger'),true);
  await assert.rejects(referenceFetch('https://example.test/workflows'),/restricted/);
  await assert.rejects(referenceFetch('/workflows/42',{method:'DELETE'}),/cancelled/);
});
