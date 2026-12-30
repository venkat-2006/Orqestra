const fieldName = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,63}$/;
const unary = new Set(['is-null', 'exists', 'is-true', 'is-false']);
const binary = new Set(['equals', 'not-equals', 'greater-than', 'less-than', 'contains']);
const scalar = value => value === null || typeof value === 'string' && value.length <= 4096 ||
  typeof value === 'boolean' || typeof value === 'number' && Number.isFinite(value);
const branchSkip = Object.freeze({ reason: 'branch_not_selected' });
const isBranchSkip = checkpoint => checkpoint.status === 'skipped' && checkpoint.output?.reason === branchSkip.reason;

function validate(step) {
  const condition = step.condition;
  if (step.depends_on?.length !== 1 || !condition || typeof condition !== 'object' ||
      Object.keys(condition).some(key => !['field', 'operator', 'value'].includes(key)) ||
      (condition.field !== undefined && (typeof condition.field !== 'string' || !fieldName.test(condition.field))) ||
      !(unary.has(condition.operator) && !Object.hasOwn(condition, 'value') ||
        binary.has(condition.operator) && Object.hasOwn(condition, 'value') && scalar(condition.value)) ||
      (['greater-than', 'less-than'].includes(condition.operator) && typeof condition.value !== 'number')) {
    throw new Error('A branch needs one dependency and a valid condition');
  }
}

function execute(step, { dependencyOutputs }) {
  const { field, operator, value } = step.condition;
  const source = dependencyOutputs[step.depends_on[0]];
  const exists = field === undefined || source !== null && typeof source === 'object' && Object.hasOwn(source, field);
  const actual = field === undefined ? source : exists ? source[field] : undefined;
  let selected;
  switch (operator) {
    case 'exists': selected = exists; break;
    case 'is-null': selected = actual === null; break;
    case 'is-true': selected = actual === true; break;
    case 'is-false': selected = actual === false; break;
    case 'equals': selected = exists && actual === value; break;
    case 'not-equals': selected = exists && actual !== value; break;
    case 'greater-than': selected = typeof actual === 'number' && actual > value; break;
    case 'less-than': selected = typeof actual === 'number' && actual < value; break;
    case 'contains': selected = Array.isArray(actual) ? actual.includes(value) :
      typeof actual === 'string' && typeof value === 'string' && actual.includes(value); break;
    default: throw new Error('Invalid branch operator');
  }
  return { selected: selected ? 'then' : 'else' };
}

function readiness(step, checkpoints) {
  const dependencies = (step.depends_on || []).map(id => checkpoints.get(id));
  if (dependencies.some(item => item.status === 'pending' || item.status === 'running')) return 'waiting';
  if (dependencies.some(item => item.status !== 'success' && !isBranchSkip(item))) return 'failed';
  if (step.when && checkpoints.get(step.when.branch).output?.selected !== step.when.path) return 'unselected';
  if (dependencies.some(isBranchSkip) &&
      (step.join !== 'any-selected' || !dependencies.some(item => item.status === 'success'))) return 'unselected';
  return 'ready';
}

module.exports = { validate, execute, readiness, branchSkip };
