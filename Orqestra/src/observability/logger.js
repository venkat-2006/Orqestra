const pino = require('pino');
require('../config/env');

const level = process.env.LOG_LEVEL ?? 'info';
if (level !== 'silent' && !Object.hasOwn(pino.levels.values, level)) {
  throw new Error('LOG_LEVEL must be a supported Pino level');
}

const logger = pino({ level });

module.exports = logger;
