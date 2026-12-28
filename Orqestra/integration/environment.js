const { Pool } = require('pg');

function testDatabase() {
  const id = process.env.ORQESTRA_TEST_ID;
  const url = new URL(process.env.DATABASE_URL);
  if (!/^[a-f0-9]{16}$/.test(id) || url.hostname !== '127.0.0.1' ||
      url.username !== 'orqestra_test' || url.pathname !== '/orqestra_test_' + id ||
      !url.password || !url.port || url.port === '5432') {
    throw new Error('Use npm run test:integration to start isolated test services');
  }
  return url;
}

async function withDatabase(suffix, callback) {
  const url = testDatabase();
  if (!/^[a-z]+$/.test(suffix)) throw new Error('Invalid test database suffix');
  const database = url.pathname.slice(1) + '_' + suffix;
  url.pathname = '/postgres';
  const admin = new Pool({ connectionString: url.href });
  try {
    await admin.query('CREATE DATABASE ' + database);
  } finally {
    await admin.end();
  }

  url.pathname = '/' + database;
  const pool = new Pool({ connectionString: url.href });
  try {
    return await callback(pool, url.href);
  } finally {
    await pool.end();
  }
}

module.exports = { testDatabase, withDatabase };
