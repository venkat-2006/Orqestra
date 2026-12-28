const { Pool } = require('pg');

function testRole(id) {
  return 'integration_' + id;
}

function testDatabase() {
  const id = process.env.ORQESTRA_TEST_ID;
  const connection = process.env.ORQESTRA_TEST_DATABASE_URL;
  if (/^[a-f0-9]{16}$/.test(id) && connection && URL.canParse(connection)) {
    const url = new URL(connection);
    if (url.protocol === 'postgresql:' && url.hostname === '127.0.0.1' &&
        url.username === testRole(id) && url.pathname === '/orqestra_test_' + id &&
        /^[a-f0-9]{48}$/.test(url.password) && Number(url.port) > 1024 &&
        url.port !== '5432' && !url.search && !url.hash) {
      return url;
    }
  }
  throw new Error('Use npm run test:integration to start isolated test services');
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

module.exports = { testDatabase, testRole, withDatabase };
