const executionService = require('./execution.service');

async function triggerWorkflow(req, reply) {
  try {
    const result = await executionService.triggerWorkflow(
      req.params.id,
      req.user.id
    );

    reply.send(result);
  } catch (err) {
    reply.status(400).send({ error: err.message });
  }
}

module.exports = { triggerWorkflow };