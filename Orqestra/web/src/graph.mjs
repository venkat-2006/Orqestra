const pattern = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;

export function arrange(steps) {
  if (!Array.isArray(steps) || steps.length > 100) throw new Error('Choose up to 100 steps.');
  const byId = new Map();
  for (const step of steps) {
    if (typeof step.id !== 'string' || !pattern.test(step.id)) throw new Error('Every step needs a valid ID.');
    if (byId.has(step.id)) throw new Error('Duplicate step ID: ' + step.id);
    byId.set(step.id, step);
  }
  const depth = new Map();
  const active = new Set();
  function visit(id) {
    if (active.has(id)) throw new Error('Dependencies form a cycle at ' + id + '.');
    if (depth.has(id)) return depth.get(id);
    const step = byId.get(id);
    if (!step) throw new Error('Unknown dependency: ' + id);
    active.add(id);
    const column = Math.max(-1, ...(step.depends_on || []).map(visit)) + 1;
    active.delete(id);
    depth.set(id, column);
    return column;
  }
  const columns = [];
  for (const step of steps) {
    const index = visit(step.id);
    (columns[index] ||= []).push(step);
  }
  return columns;
}

export function renameStep(steps, oldId, newId) {
  if (oldId !== newId && steps.some(step => step.id === newId)) throw new Error('That step ID is already in use.');
  return steps.map(step => ({
    ...step, id: step.id === oldId ? newId : step.id,
    ...(step.depends_on ? { depends_on: step.depends_on.map(id => id === oldId ? newId : id) } : {}),
    ...(step.when?.branch === oldId ? { when: { ...step.when, branch: newId } } : {})
  }));
}

export function deleteStep(steps, id) {
  return steps.filter(step => step.id !== id).map(step => {
    const next = step.depends_on ? { ...step, depends_on: step.depends_on.filter(dep => dep !== id) } : { ...step };
    if (next.when?.branch === id) delete next.when;
    if (next.join && (next.depends_on?.length ?? 0) < 2) delete next.join;
    return next;
  });
}
