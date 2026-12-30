function equal(left, right) {
  if (left === right) return true;
  if (!left || !right || typeof left !== 'object' || typeof right !== 'object' ||
      Array.isArray(left) !== Array.isArray(right)) return false;
  const keys = Object.keys(left);
  return keys.length === Object.keys(right).length &&
    keys.every(key => Object.hasOwn(right, key) && equal(left[key], right[key]));
}

export function workflowChanges(saved, draft) {
  const changes = [];
  const add = (kind, label, detail) => changes.push({ kind, label, detail });
  if (saved.name.trim() !== draft.name.trim()) add('Metadata', 'Workflow name');
  if (saved.trigger_type !== draft.trigger_type) add('Trigger', 'Trigger type', `${saved.trigger_type} → ${draft.trigger_type}`);
  if (draft.trigger_type === 'cron' && (saved.trigger_type !== 'cron' ||
      saved.cron_expression?.trim() !== draft.cron_expression?.trim() ||
      Boolean(saved.schedule_enabled) !== Boolean(draft.schedule_enabled))) add('Trigger', 'Cron settings');

  const { steps: previous, editor_layout: previousLayout = [], inputs: previousInputs = [], ...previousOptions } = saved.config;
  const { steps: next, editor_layout: nextLayout = [], inputs: nextInputs = [], ...nextOptions } = draft.config;
  const previousById = new Map(previous.map(step => [step.id, step]));
  const nextIds = new Set(next.map(step => step.id));
  for (const { id } of previous) {
    if (!nextIds.has(id)) add('Removed', id, 'Step removed');
  }
  for (const { id, depends_on: dependencies = [], ...configuration } of next) {
    const existing = previousById.get(id);
    if (!existing) {
      add('Added', id, `Step added · ${configuration.type}`);
      continue;
    }
    const { id: _id, depends_on: oldDependencies = [], ...oldConfiguration } = existing;
    if (!equal(oldConfiguration, configuration)) add('Configuration', id, 'Action configuration changed');
    const added = dependencies.filter(dependency => !oldDependencies.includes(dependency));
    const removed = oldDependencies.filter(dependency => !dependencies.includes(dependency));
    if (added.length || removed.length) add('Dependencies', id,
      [...added.map(dependency => '+ ' + dependency), ...removed.map(dependency => '− ' + dependency)].join(' · '));
    else if (!equal(oldDependencies, dependencies)) add('Dependencies', id, 'Dependencies reordered');
  }
  if (!equal(previousOptions, nextOptions)) add('Configuration', 'Workflow options');
  if (!equal(previousInputs, nextInputs)) add('Configuration', 'Input definitions');
  if (previous.length === next.length && previous.every(step => nextIds.has(step.id)) &&
      !equal(previous.map(step => step.id), next.map(step => step.id))) add('Configuration', 'Step order');
  const points = layout => Object.fromEntries(Array.isArray(layout) ? layout.filter(Boolean).map(({ id, x, y }) => [id, [x, y]]) : []);
  if (!equal(points(previousLayout), points(nextLayout))) add('Layout', 'Canvas positions', 'Editor only');
  return changes;
}
