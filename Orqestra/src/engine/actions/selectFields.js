const fieldName = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,63}$/;
const reserved = new Set(['__proto__', 'prototype', 'constructor']);
const isFieldName = field => typeof field === 'string' && fieldName.test(field) && !reserved.has(field);

function validate(step) {
  const { depends_on, fields } = step;
  if (!Array.isArray(depends_on) || depends_on.length !== 1 || !Array.isArray(fields) ||
      fields.length < 1 || fields.length > 20 || new Set(fields).size !== fields.length ||
      !fields.every(isFieldName)) {
    throw new Error('Select fields requires one dependency and 1 to 20 unique field names');
  }
}

function execute({ depends_on: [source], fields }, { dependencyOutputs }) {
  const input = Object.hasOwn(dependencyOutputs, source) ? dependencyOutputs[source] : null;
  const values = [];
  const missing = [];
  for (const field of fields) {
    if (input && typeof input === 'object' && !Array.isArray(input) && Object.hasOwn(input, field)) {
      values.push([field, input[field]]);
    } else missing.push(field);
  }
  return { values: Object.fromEntries(values), missing };
}

module.exports = { validate, execute, isFieldName };
