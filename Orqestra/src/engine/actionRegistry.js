const httpAction = require('./actions/httpAction');
const logAction = require('./actions/logAction');
const unstableAction =
  require('./actions/unstableAction');

const registry = {
  http: httpAction,
  log: logAction,
   unstable: unstableAction
};

module.exports = registry;