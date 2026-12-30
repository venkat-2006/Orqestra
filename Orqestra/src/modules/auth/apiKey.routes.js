const keys = require('./apiKey.model');
const { keyId } = require('./apiKeySecret');
const { idParams } = require('../../utils/httpErrors');

async function routes(app) {
  const { user, workflowRead, workflowWrite } = app.apiLimits;
  app.get('/', { preHandler: [app.authenticate, user, workflowRead] },
    async req => ({ keys: await keys.list(req.user.id) }));
  app.post('/', {
    preHandler: [app.authenticate, user, workflowWrite],
    schema: { body: {
      type: 'object', required: ['name', 'workflow_id', 'scopes', 'expires_in_days'],
      properties: {
        name: { type: 'string', minLength: 1, maxLength: 80 },
        workflow_id: idParams.properties.id,
        scopes: { type: 'array', minItems: 1, maxItems: 3, uniqueItems: true, items: { type: 'string', enum: keys.scopes } },
        expires_in_days: { type: 'integer', minimum: 1, maximum: 90 }
      }
    } }
  }, async (req, reply) => reply.code(201).send(await keys.create(req.user.id, req.body)));
  app.delete('/:id', {
    preHandler: [app.authenticate, user, workflowWrite],
    schema: { params: { type: 'object', required: ['id'], properties: {
      id: { type: 'string', pattern: keyId.source }
    } } }
  }, async (req, reply) => {
    await keys.revoke(req.user.id, req.params.id);
    return reply.code(204).send();
  });
}

module.exports = routes;
