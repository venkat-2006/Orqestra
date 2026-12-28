const controller = require('./workflow.controller');
const { createWorkflowSchema } = require('./workflow.schema');
const { idParams } = require('../../utils/httpErrors');

async function routes(fastify) {
  fastify.post(
    '/',
    {
      preHandler: [fastify.authenticate],
      schema: createWorkflowSchema
    },
    controller.createWorkflow
  );

  fastify.get(
    '/',
    { preHandler: [fastify.authenticate] },
    controller.getWorkflows
  );

  fastify.get(
    '/:id',
    { preHandler: [fastify.authenticate], schema: { params: idParams } },
    controller.getWorkflow
  );

  fastify.delete(
    '/:id',
    { preHandler: [fastify.authenticate], schema: { params: idParams } },
    controller.deleteWorkflow
  );
}

module.exports = routes;
