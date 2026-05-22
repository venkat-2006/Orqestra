const controller = require('./workflow.controller');
const { createWorkflowSchema } = require('./workflow.schema');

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
    { preHandler: [fastify.authenticate] },
    controller.getWorkflow
  );

  fastify.delete(
    '/:id',
    { preHandler: [fastify.authenticate] },
    controller.deleteWorkflow
  );
}

module.exports = routes;