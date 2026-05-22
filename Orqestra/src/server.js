const Fastify = require('fastify');
const authRoutes = require('./modules/auth/auth.routes');
const workflowRoutes = require('./modules/workflow/workflow.routes');
const authPlugin = require('./plugins/auth');
const { PORT } = require('./config/env');

const app = Fastify();

async function start() {
  await app.register(authPlugin);
  await app.register(authRoutes, { prefix: '/auth' });
  await app.register(workflowRoutes, { prefix: '/workflows' });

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
  console.log(`Server running on port ${PORT}`);
}

start();