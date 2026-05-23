const httpAction = require('./actions/httpAction');
const logAction = require('./actions/logAction');

const registry = {
  http: httpAction,
  log: logAction
};

module.exports = registry;