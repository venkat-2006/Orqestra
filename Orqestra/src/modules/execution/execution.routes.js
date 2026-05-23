const controller = require('./execution.controller');

async function routes(fastify) {
  fastify.post(
    '/:id/trigger',
    {
      preHandler: [fastify.authenticate]
    },
    controller.triggerWorkflow
  );
}

module.exports = routes;