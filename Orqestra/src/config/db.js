const { Pool } = require('pg');
const { getDatabaseUrl } = require('./env');

const pool = new Pool({
  connectionString: getDatabaseUrl()
});

module.exports = pool;
