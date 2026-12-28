const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { Pool } = require('pg');
const { getDatabaseUrl } = require('../src/config/env');
const { runPgTool } = require('./pg-tools');
const { baselineEvidence } = require('./baseline-evidence');

async function main() {
  if (process.argv.length !== 3) throw new Error('Provide an existing protected backup directory');
  const parent = fs.realpathSync(process.argv[2]);
  const repository = fs.realpathSync(path.resolve(__dirname, '../..'));
  const relative = path.relative(repository, parent);
  if (!relative || (!relative.startsWith('..' + path.sep) && relative !== '..' && !path.isAbsolute(relative))) {
    throw new Error('Backup directory must be outside the repository');
  }

  const url = new URL(getDatabaseUrl());
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) || url.search || url.hash) {
    throw new Error('Backup source must be a plain loopback PostgreSQL URL');
  }
  const pool = new Pool({ connectionString: url.href, connectionTimeoutMillis: 5000, statement_timeout: 10000 });
  let client;
  try {
    client = await pool.connect();
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    await client.query("SET LOCAL TIME ZONE 'UTC'");
    const { rows: [source] } = await client.query(
      'SELECT pg_database_size(current_database()) AS bytes, pg_export_snapshot() AS snapshot'
    );
    const bytes = Number(source.bytes);
    const disk = fs.statfsSync(parent);
    if (!Number.isSafeInteger(bytes) || bytes > 128 * 1024 * 1024 || disk.bavail * disk.bsize < Math.max(bytes * 4, 64 * 1024 * 1024)) {
      throw new Error('Source or available space is outside the local rehearsal limits');
    }
    const startedAt = new Date().toISOString();
    const evidence = await baselineEvidence(client);
    const dir = fs.mkdtempSync(path.join(parent, 'recovered-'));
    const archive = path.join(dir, 'database.dump');
    runPgTool('pg_dump', ['--format=custom', '--no-password', '--lock-wait-timeout=5s',
      '--snapshot=' + source.snapshot, '--file=' + archive], url);
    await client.query('ROLLBACK');
    runPgTool('pg_restore', ['--list', archive], url);
    const size = fs.statSync(archive).size;
    const sha256 = createHash('sha256').update(fs.readFileSync(archive)).digest('hex');
    fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({ startedAt, bytes, size, sha256, evidence }, null, 2));
    console.log(JSON.stringify({ archive, startedAt, sourceBytes: bytes, size, sha256,
      counts: Object.fromEntries(Object.entries(evidence).map(([table, row]) => [table, row.count ?? row])) }));
  } finally {
    if (client) {
      await client.query('ROLLBACK').catch(() => {});
      client.release();
    }
    await pool.end();
  }
}

main().catch(() => {
  console.error('Backup did not complete. No restore or migration was attempted.');
  process.exitCode = 1;
});
