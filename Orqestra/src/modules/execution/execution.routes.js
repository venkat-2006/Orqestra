const controller = require('./execution.controller');
const { idParams } = require('../../utils/httpErrors');

async function routes(fastify) {
  const { user, triggerRequest, triggerAdmission, executionRead } = fastify.apiLimits;
  fastify.post(
    '/:id/trigger',
    {
      preHandler: [fastify.authenticate, user, triggerRequest],
      schema: { params: idParams }
    },
    (req, reply) => controller.triggerWorkflow(req, reply, () => triggerAdmission(req, reply))
  );

  fastify.get(
    '/:id',
    {
      preHandler: [fastify.authenticate, user, executionRead],
      schema: { params: idParams }
    },
    controller.getExecution
  );
}

module.exports = routes;
