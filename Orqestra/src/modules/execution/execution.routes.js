const controller = require('./execution.controller');
const { idParams } = require('../../utils/httpErrors');

async function routes(fastify) {
  fastify.post(
    '/:id/trigger',
    {
      preHandler: [fastify.authenticate],
      schema: { params: idParams }
    },
    controller.triggerWorkflow
  );

  fastify.get(
    '/:id',
    {
      preHandler: [fastify.authenticate],
      schema: { params: idParams }
    },
    controller.getExecution
  );
}

module.exports = routes;
