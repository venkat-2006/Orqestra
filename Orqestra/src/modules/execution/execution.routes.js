const controller = require('./execution.controller');
const { idParams } = require('../../utils/httpErrors');
const { history, historyQuery, overview } = require('./executionHistory');
const { readInteger } = require('../../config/env');
const pool = require('../../config/db');

async function routes(fastify) {
  const { user, triggerRequest, triggerAdmission, executionRead } = fastify.apiLimits;
  const read = [fastify.authenticate, user, executionRead];
  fastify.get('/', { preHandler: read, schema: { querystring: historyQuery } }, history);
  fastify.get('/overview', { preHandler: read }, overview);
  fastify.get('/usage', { preHandler: read }, async req => {
    const limit = readInteger('EXECUTION_DAILY_QUOTA', 0, 0, 100000);
    const { rows: [row] } = await pool.query(`SELECT
      COALESCE((SELECT accepted FROM public.execution_daily_quota
        WHERE user_id=$1 AND utc_day=(statement_timestamp() AT TIME ZONE 'UTC')::date), 0) AS accepted,
      (date_trunc('day', statement_timestamp() AT TIME ZONE 'UTC') + interval '1 day') AT TIME ZONE 'UTC' AS resets_at`,
    [req.user.id]);
    return { accepted: limit ? row.accepted : null, limit: limit || null, resets_at: row.resets_at };
  });
  fastify.post(
    '/:id/trigger',
    {
      preHandler: [fastify.authenticateFor('execution:trigger', true), user, triggerRequest, fastify.recordApiKeyUse],
      schema: { params: idParams }
    },
    (req, reply) => controller.triggerWorkflow(req, reply, () => triggerAdmission(req, reply))
  );

  fastify.get(
    '/:id',
    {
      preHandler: [fastify.authenticateFor('execution:read'), user, executionRead, fastify.recordApiKeyUse],
      schema: { params: idParams }
    },
    controller.getExecution
  );
}

module.exports = routes;
