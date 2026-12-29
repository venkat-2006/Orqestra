const { Pool } = require('pg');
const { getDatabaseUrl, readInteger } = require('./env');
const logger = require('../observability/logger');

const pool = new Pool({
  connectionString: getDatabaseUrl(),
  connectionTimeoutMillis: 5000,
  max: readInteger('PG_POOL_MAX', 10, 1, 100)
});
pool.on('error', () => logger.error('Idle PostgreSQL connection failed'));

module.exports = pool;
