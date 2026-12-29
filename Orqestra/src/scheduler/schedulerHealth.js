const Fastify = require('fastify');
const logger = require('../observability/logger');
const { readPort } = require('../config/env');

const app = Fastify();

app.get('/scheduler-health', async () => {
  return {
    status: 'healthy'
  };
});

const SCHEDULER_HEALTH_PORT = readPort('SCHEDULER_HEALTH_PORT', 4002);

app.listen({ port: SCHEDULER_HEALTH_PORT, host: '127.0.0.1' }, (err) => {
  if (err) {
    logger.error('Scheduler health listener startup failed');
    process.exit(1);
  }
  logger.info(`Scheduler health check listening on port ${SCHEDULER_HEALTH_PORT}`);
});

module.exports = app;


// Require it from wherever your scheduler process boots up, e.g.:
//   require('./schedulerHealth');
// at the top/bottom of your scheduler's main file, the same way
