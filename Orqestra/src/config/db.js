const { Pool } = require('pg');
const { getDatabaseUrl } = require('./env');
const logger = require('../observability/logger');

const pool = new Pool({
  connectionString: getDatabaseUrl(),
  connectionTimeoutMillis: 5000
});
pool.on('error', () => logger.error('Idle PostgreSQL connection failed'));

module.exports = pool;
