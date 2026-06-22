const httpAction = require('./actions/httpAction');
const logAction = require('./actions/logAction');
const unstableAction =
  require('./actions/unstableAction');
  const slowAction= require('./actions/slowAction');

const registry = {
  http: httpAction,
  log: logAction,
   unstable: unstableAction,
   slow: slowAction
};

module.exports = registry;