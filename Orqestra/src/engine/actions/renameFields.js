const { execute: select, isFieldName } = require('./selectFields');

function validate({ depends_on, mapping }) {
  if (!Array.isArray(depends_on) || depends_on.length !== 1 ||
      !Array.isArray(mapping) || mapping.length < 1 || mapping.length > 20 ||
      !mapping.every(pair => pair && Object.keys(pair).length === 2 &&
        Object.hasOwn(pair, 'from') && Object.hasOwn(pair, 'to') && isFieldName(pair.from) && isFieldName(pair.to)) ||
      new Set(mapping.map(pair => pair.from)).size !== mapping.length ||
      new Set(mapping.map(pair => pair.to)).size !== mapping.length) {
    throw new Error('Rename fields requires one dependency and 1 to 20 unique field mappings');
  }
}

function execute({ depends_on, mapping }, context) {
  const { values, missing } = select({ depends_on, fields: mapping.map(pair => pair.from) }, context);
  return {
    values: Object.fromEntries(mapping.filter(({ from }) => Object.hasOwn(values, from))
      .map(({ from, to }) => [to, values[from]])),
    missing
  };
}

module.exports = { validate, execute };
