const controller = require('./workflow.controller');
const { createWorkflowSchema } = require('./workflow.schema');
const { idParams } = require('../../utils/httpErrors');

async function routes(fastify) {
  const { user, workflowRead, workflowWrite } = fastify.apiLimits;
  const read = [fastify.authenticate, user, workflowRead];
  const write = [fastify.authenticate, user, workflowWrite];
  fastify.post(
    '/',
    {
      preHandler: write,
      schema: createWorkflowSchema
    },
    controller.createWorkflow
  );

  fastify.get(
    '/',
    { preHandler: read },
    controller.getWorkflows
  );

  fastify.get(
    '/:id',
    { preHandler: read, schema: { params: idParams } },
    controller.getWorkflow
  );

  fastify.delete(
    '/:id',
    { preHandler: write, schema: { params: idParams } },
    controller.deleteWorkflow
  );
}

module.exports = routes;
