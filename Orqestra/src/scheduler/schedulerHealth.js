const Fastify = require('fastify');
const logger = require('../observability/logger');

const app = Fastify();

app.get('/scheduler-health', async () => {
  return {
    status: 'healthy'
  };
});

const SCHEDULER_HEALTH_PORT = process.env.SCHEDULER_HEALTH_PORT || 4002;

app.listen({ port: SCHEDULER_HEALTH_PORT }, () => {
  logger.info(`Scheduler health check listening on port ${SCHEDULER_HEALTH_PORT}`);
});

module.exports = app;


// Require it from wherever your scheduler process boots up, e.g.:
//   require('./schedulerHealth');
// at the top/bottom of your scheduler's main file, the same way
