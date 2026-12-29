const Fastify = require('fastify');
const logger = require('../observability/logger');
const { readPort } = require('../config/env');

const app = Fastify();

app.get('/worker-health', async () => {
  return {
    status: 'healthy'
  };
});

const WORKER_HEALTH_PORT = readPort('WORKER_HEALTH_PORT', 4001);

app.listen({ port: WORKER_HEALTH_PORT, host: '127.0.0.1' }, (err) => {
  if (err) {
    logger.error('Worker health listener startup failed');
    process.exit(1);
  }
  logger.info(`Worker health check listening on port ${WORKER_HEALTH_PORT}`);
});

module.exports = app;
