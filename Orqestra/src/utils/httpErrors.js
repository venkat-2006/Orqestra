const logger = require('../observability/logger');

class HttpError extends Error {
  constructor(statusCode, message) {
    super(message);
    this.statusCode = statusCode;
  }
}

function handleError(err, req, reply) {
  if (err instanceof HttpError) {
    return reply.code(err.statusCode).send({ error: err.message });
  }

  const status = err.statusCode;
  if (Number.isInteger(status) && status >= 400 && status < 500) {
    return reply.code(status).send({ error: 'Invalid request' });
  }

  logger.error({ requestId: req.id }, 'Unhandled API error');
  return reply.code(500).send({ error: 'Internal server error' });
}

const idParams = {
  type: 'object',
  required: ['id'],
  properties: { id: { type: 'integer', minimum: 1, maximum: 2147483647 } }
};

module.exports = { HttpError, handleError, idParams };
