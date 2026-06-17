const Fastify = require('fastify');
const logger = require('../observability/logger');

const app = Fastify();

app.get('/worker-health', async () => {
  return {
    status: 'healthy'
  };
});

const WORKER_HEALTH_PORT = process.env.WORKER_HEALTH_PORT || 4001;

app.listen({ port: WORKER_HEALTH_PORT }, () => {
  logger.info(`Worker health check listening on port ${WORKER_HEALTH_PORT}`);
});

module.exports = app;