const controller = require('./execution.controller');
const { idParams } = require('../../utils/httpErrors');
const { history, historyQuery, overview } = require('./executionHistory');

async function routes(fastify) {
  const { user, triggerRequest, triggerAdmission, executionRead } = fastify.apiLimits;
  const read = [fastify.authenticate, user, executionRead];
  fastify.get('/', { preHandler: read, schema: { querystring: historyQuery } }, history);
  fastify.get('/overview', { preHandler: read }, overview);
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
      preHandler: read,
      schema: { params: idParams }
    },
    controller.getExecution
  );
}

module.exports = routes;
