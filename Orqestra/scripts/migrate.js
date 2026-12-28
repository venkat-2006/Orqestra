const { Pool } = require('pg');
const { getDatabaseUrl } = require('../src/config/env');
const { MigrationError, runMigrations } = require('../src/config/migrations');

async function main() {
  const mode = process.argv[2];
  if (!['apply', 'status'].includes(mode) || process.argv.length !== 3) {
    throw new MigrationError('Usage: node scripts/migrate.js <apply|status>');
  }

  let connectionString;
  try {
    connectionString = getDatabaseUrl('MIGRATION_DATABASE_URL');
  } catch (error) {
    throw new MigrationError(error.message);
  }

  const pool = new Pool({ connectionString, connectionTimeoutMillis: 5000 });
  try {
    const result = await runMigrations(pool, { apply: mode === 'apply' });
    for (const file of result.applied) console.log(`Already applied: ${file}`);
    for (const file of result.added) console.log(`Applied: ${file}`);
    for (const file of result.pending) console.log(`Pending: ${file}`);
    if (!result.pending.length && !result.added.length) console.log('No pending migrations');
  } finally {
    await pool.end();
  }
}

main().catch(error => {
  console.error(error instanceof MigrationError ? error.message : 'Could not run migrations');
  process.exitCode = 1;
});
