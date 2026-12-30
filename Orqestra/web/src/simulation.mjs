import { arrange } from './graph.mjs';

function project(fields, source) {
  const values = fields.filter(field => source && Object.hasOwn(source,field));
  return { values:Object.fromEntries(values.map(field=>[field,source[field]])),
    missing:fields.filter(field=>!values.includes(field)) };
}

function rename(mapping, source) {
  const { values, missing } = project(mapping.map(pair => pair.from), source);
  return { values: Object.fromEntries(mapping.filter(({ from }) => Object.hasOwn(values, from))
    .map(({ from, to }) => [to, values[from]])), missing };
}

export function simulationPlan(steps, scenario = 'success', inputs = {}) {
  const events = [];
  const outcomes = new Map();
  const target = steps[0]?.id;
  for (const step of arrange(steps).flat()) {
    const deps = (step.depends_on || []).map(id => outcomes.get(id));
    const start = Math.max(0, ...deps.map(dependency => dependency.end)) + 250;
    const add = (time, state, message, output) => events.push({ time, id: step.id, state, message, output });
    const failureBlocked = deps.some(dep => dep.state !== 'success' && !dep.unselected);
    const unselected = !failureBlocked && (
      step.when && outcomes.get(step.when.branch)?.output?.selected !== step.when.path ||
      deps.some(dep => dep.unselected) && (step.join !== 'any-selected' || !deps.some(dep => dep.state === 'success'))
    );
    if (failureBlocked || unselected) {
      const output = unselected ? { reason:'branch_not_selected' } : undefined;
      add(start, 'skipped', unselected ? 'Branch path was not selected' : 'Skipped after dependency failure', output);
      outcomes.set(step.id, { end: start, state: 'skipped', unselected });
      continue;
    }
    add(start, 'running', 'Attempt 1 started');
    const failure = step.id === target && scenario === 'permanent';
    const retry = step.id === target && scenario === 'transient';
    const end = start + (retry ? 2400 : 900);
    if (retry) {
      add(start + 500, 'retrying', 'Transient failure · retry in 1,000 ms');
      add(start + 1500, 'running', 'Attempt 2 started');
    }
    const output = step.type === 'http' ? { status: 200, data: { service: 'fixture', healthy: true }, simulated: true }
      : step.type === 'collect' ? Object.fromEntries((step.depends_on || []).filter(id => outcomes.get(id).state === 'success')
        .map(id => [id, outcomes.get(id).output]))
      : step.type === 'select-fields' ? project(step.fields, deps[0]?.output)
      : step.type === 'rename-fields' ? rename(step.mapping, deps[0]?.output)
      : step.type === 'workflow-inputs' ? { ...inputs }
      : step.type === 'branch' ? { selected: route(step.condition, deps[0]?.output) }
      : { message: step.message };
    const state = failure ? 'failed' : 'success';
    add(end, state, failure ? 'Permanent action failure' : 'Checkpoint completed', failure ? undefined : output);
    outcomes.set(step.id, { end, state, output });
  }
  return events.sort((a,b) => a.time - b.time);
}

function route({ field, operator, value }, source) {
  const exists = field === undefined || source !== null && typeof source === 'object' && Object.hasOwn(source, field);
  const actual = field === undefined ? source : exists ? source[field] : undefined;
  const conditions = {
    exists: () => exists,
    'is-null': () => actual === null,
    'is-true': () => actual === true,
    'is-false': () => actual === false,
    equals: () => exists && actual === value,
    'not-equals': () => exists && actual !== value,
    'greater-than': () => typeof actual === 'number' && actual > value,
    'less-than': () => typeof actual === 'number' && actual < value,
    contains: () => Array.isArray(actual) ? actual.includes(value) :
      typeof actual === 'string' && typeof value === 'string' && actual.includes(value)
  };
  return conditions[operator]?.() ? 'then' : 'else';
}

export function simulatedRequest(receipts, key, workflow) {
  const previous = receipts.get(key);
  if (previous) return previous.workflow === workflow
    ? { status: 202, execution_id: previous.id, reused: true }
    : { status: 409, error: 'Idempotency key already used for a different request' };
  const id = 'demo-' + (receipts.size + 1);
  receipts.set(key, { workflow, id });
  return { status: 202, execution_id: id, reused: false };
}

export function connectDependency(steps, source, target) {
  if (!steps.some(step => step.id === source) || !steps.some(step => step.id === target)) {
    throw new Error('Choose two existing steps.');
  }
  const next = steps.map(step => step.id === target
    ? { ...step, depends_on: [...new Set([...(step.depends_on || []), source])] } : step);
  arrange(next);
  return next;
}
