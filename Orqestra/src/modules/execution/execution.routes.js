const controller = require('./execution.controller');

async function routes(fastify) {
  fastify.post(
    '/:id/trigger',
    {
      preHandler: [fastify.authenticate]
    },
    controller.triggerWorkflow
  );

  fastify.get(
    '/:id',
    {
      preHandler: [fastify.authenticate]
    },
    controller.getExecution
  );
}

module.exports = routes;