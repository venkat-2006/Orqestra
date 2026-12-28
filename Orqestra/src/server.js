const Fastify = require('fastify');
const { readPort } = require('./config/env');
const PORT = readPort('PORT');
const logger = require('./observability/logger');
const { handleError } = require('./utils/httpErrors');
const authRoutes = require('./modules/auth/auth.routes');
const workflowRoutes = require('./modules/workflow/workflow.routes');
const executionRoutes = require('./modules/execution/execution.routes');
const authPlugin = require('./plugins/auth');
const { onShutdown } = require('./config/shutdown');
const pool = require('./config/db');

const app = Fastify();
app.setErrorHandler(handleError);

async function start() {
  await app.register(authPlugin);
  await app.register(authRoutes, { prefix: '/auth' });
  await app.register(workflowRoutes, { prefix: '/workflows' });
  app.register(executionRoutes, { prefix: '/executions' });

  app.get(
    '/health',
    async () => {
      return {
        status: 'healthy'
      };
    }
  );

  app.get(
    '/protected',
    {
      preHandler: app.authenticate
    },
    async (req, reply) => {
      return {
        message: 'You are authenticated',
        user: req.user
      };
    }
  );

  await app.listen({ port: PORT });
  logger.info(`Server running on port ${PORT}`);
}

const startup = start();
onShutdown(async () => {
  await startup;
  try {
    await app.close();
  } finally {
    await pool.end();
  }
});
startup.catch(() => {
  logger.error('API startup failed');
  process.exit(1);
});
