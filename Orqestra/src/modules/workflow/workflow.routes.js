const controller = require('./workflow.controller');
const { createWorkflowSchema } = require('./workflow.schema');
const { idParams } = require('../../utils/httpErrors');
const service = require('./workflow.service');
const model = require('./workflow.model');
const { validateDefinition } = require('./workflowDefinition');
const { listActions } = require('../../engine/actionRegistry');
const { parseWorkflow, serializeWorkflow } = require('../../portability/workflowDocument');

const format = { type: 'string', enum: ['json', 'yaml'] };
const documentSchema = {
  type: 'object', required: ['format', 'document'],
  properties: { format, document: { type: 'string', maxLength: 262144 } }
};
const revisionParams = {
  type: 'object', required: ['id', 'number'],
  properties: { id: idParams.properties.id, number: idParams.properties.id }
};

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
    { preHandler: [fastify.authenticateFor('workflow:read', true), user, workflowRead, fastify.recordApiKeyUse],
      schema: { params: idParams } },
    controller.getWorkflow
  );
  fastify.get('/actions', { preHandler: read }, async () => ({ actions: listActions() }));
  fastify.put('/:id', { preHandler: write, schema: { ...createWorkflowSchema, params: idParams } },
    req => service.updateWorkflow(req.params.id, req.user.id, req.body, req.headers['if-workflow-revision']));
  fastify.get('/:id/revisions', {
    preHandler: read,
    schema: { params: idParams, querystring: {
      type: 'object', properties: { before: idParams.properties.id, limit: { type: 'integer', minimum: 1, maximum: 50, default: 20 } }
    } }
  }, async req => {
    const { before, limit } = req.query;
    const rows = await model.listRevisions(req.params.id, req.user.id, before, limit + 1);
    const revisions = rows.slice(0, limit);
    return { revisions, next_before: rows.length > limit ? revisions.at(-1).number : null };
  });
  fastify.get('/:id/revisions/:number', { preHandler: read, schema: { params: revisionParams } },
    req => model.getRevision(req.params.id, req.user.id, req.params.number));
  fastify.post('/:id/revisions/:number/restore', { preHandler: write, schema: { params: revisionParams } },
    req => service.restoreWorkflow(req.params.id, req.user.id, req.params.number, req.headers['if-workflow-revision']));
  fastify.post('/validate', { preHandler: read, schema: createWorkflowSchema }, async req => {
    const definition = validateDefinition(req.body);
    return { valid: true, ...(definition.nextScheduledAt && { schedule_preview: {
      next_at: definition.nextScheduledAt, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone
    } }) };
  });
  fastify.post('/validate-document', { preHandler: read, schema: { body: documentSchema } }, async req => ({
    valid: true, spec: parseWorkflow(req.body.document, req.body.format)
  }));
  fastify.post('/import', { preHandler: write, schema: { body: documentSchema } },
    req => service.createWorkflow(req.user.id, parseWorkflow(req.body.document, req.body.format)));
  fastify.get('/:id/export', {
    preHandler: read,
    schema: { params: idParams, querystring: { type: 'object', properties: { format } } }
  }, async (req, reply) => {
    const workflow = await service.getWorkflow(req.params.id, req.user.id);
    const yaml = req.query.format === 'yaml';
    return reply.header('Cache-Control', 'no-store')
      .header('Content-Disposition', 'attachment; filename="workflow-' + workflow.id + (yaml ? '.yaml' : '.json') + '"')
      .type(yaml ? 'application/yaml' : 'application/json')
      .send(Buffer.from(serializeWorkflow(workflow, req.query.format)));
  });

  fastify.delete(
    '/:id',
    { preHandler: write, schema: { params: idParams } },
    controller.deleteWorkflow
  );
}

module.exports = routes;
