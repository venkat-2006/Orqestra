const { createHash } = require('node:crypto');
const { readFile, readdir } = require('node:fs/promises');
const { join } = require('node:path');

const migrationsDirectory = join(__dirname, '../../migrations');
const ledger = 'public.orqestra_schema_migrations';

class MigrationError extends Error {}

async function loadMigrations(directory) {
  const files = (await readdir(directory)).filter(file => /\.sql$/i.test(file)).sort();
  if (!files.length) throw new MigrationError('No SQL migrations found');

  return Promise.all(files.map(async (file, index) => {
    const match = /^(\d{4})_[a-z0-9_]+\.sql$/.exec(file);
    if (!match || Number(match[1]) !== index + 1) {
      throw new MigrationError('Migration filenames must use consecutive versions starting at 0001');
    }
    const sql = (await readFile(join(directory, file), 'utf8')).replace(/\r\n/g, '\n');
    const checksum = createHash('sha256').update(sql).digest('hex');
    return { version: Number(match[1]), file, sql, checksum };
  }));
}

async function runMigrations(pool, { apply = false, directory = migrationsDirectory } = {}) {
  const migrations = await loadMigrations(directory);
  const client = await pool.connect();
  let rollbackFailure;
  try {
    if (apply) {
      await client.query('BEGIN ISOLATION LEVEL READ COMMITTED');
      await client.query("SET LOCAL lock_timeout = '10s'");
      await client.query('SET LOCAL search_path = pg_catalog, public');
      await client.query('SELECT pg_advisory_xact_lock(175870095, 73102)');
      await client.query(`
        CREATE TABLE IF NOT EXISTS ${ledger} (
          version integer PRIMARY KEY CHECK (version > 0),
          filename text NOT NULL UNIQUE,
          checksum text NOT NULL,
          applied_at timestamptz NOT NULL DEFAULT now()
        )
      `);
    } else {
      await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
      await client.query('SET LOCAL search_path = pg_catalog, public');
    }

    const relation = await client.query('SELECT to_regclass($1) AS name', [ledger]);
    const applied = relation.rows[0].name
      ? (await client.query(`SELECT version, filename, checksum FROM ${ledger} ORDER BY version`)).rows
      : [];

    for (const [index, row] of applied.entries()) {
      const migration = migrations[index];
      if (!migration || row.version !== migration.version || row.filename !== migration.file ||
          row.checksum !== migration.checksum) {
        throw new MigrationError(`Migration history differs at version ${index + 1}`);
      }
    }

    const pending = migrations.slice(applied.length);
    if (apply) {
      for (const migration of pending) {
        try {
          await client.query(migration.sql);
          await client.query(`INSERT INTO ${ledger} (version, filename, checksum) VALUES ($1, $2, $3)`,
            [migration.version, migration.file, migration.checksum]);
        } catch (error) {
          const code = /^[A-Z0-9]{5}$/.test(error.code) ? ` (SQLSTATE ${error.code})` : '';
          throw new MigrationError(`Migration ${migration.file} failed${code}`, { cause: error });
        }
      }
    }

    await client.query('COMMIT');
    return {
      applied: migrations.slice(0, applied.length).map(entry => entry.file),
      added: apply ? pending.map(entry => entry.file) : [],
      pending: apply ? [] : pending.map(entry => entry.file)
    };
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch (err) {
      rollbackFailure = err;
    }
    throw error;
  } finally {
    client.release(rollbackFailure);
  }
}

module.exports = { MigrationError, runMigrations };
