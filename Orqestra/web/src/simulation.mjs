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
    if (deps.some(dep => dep.state !== 'success')) {
      add(start, 'skipped', 'Skipped after dependency failure');
      outcomes.set(step.id, { end: start, state: 'skipped' });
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
      : step.type === 'collect' ? Object.fromEntries((step.depends_on || []).map(id => [id, outcomes.get(id).output]))
      : step.type === 'select-fields' ? project(step.fields, deps[0]?.output)
      : step.type === 'rename-fields' ? rename(step.mapping, deps[0]?.output)
      : step.type === 'workflow-inputs' ? { ...inputs }
      : { message: step.message };
    const state = failure ? 'failed' : 'success';
    add(end, state, failure ? 'Permanent action failure' : 'Checkpoint completed', failure ? undefined : output);
    outcomes.set(step.id, { end, state, output });
  }
  return events.sort((a,b) => a.time - b.time);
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
