const { Pool } = require('pg');
const Redis = require('ioredis');
const { runMigrations } = require('../src/config/migrations');
const { profile, getDatabaseUrl, getJwtSecret, readFlag, readPort, readInteger } = require('../src/config/env');
const { redisOptions, redisPrefix } = require('../src/queue/redisConfig');
const { readApiRateLimits } = require('../src/config/apiRateLimits');
const { dashboardEnabled } = require('../src/dashboard');
const { opsSettings } = require('../src/observability/routes');
const { settings: oauthSettings } = require('../src/modules/auth/oauthProvider');
const { settings: alertSettings } = require('../src/modules/execution/executionAlerts');
const { existsSync } = require('node:fs');
const path = require('node:path');

async function main() {
  const dependenciesOnly = process.argv[2] === '--dependencies-only';
  readPort('PORT');
  readPort('WORKER_HEALTH_PORT', 4001);
  readPort('SCHEDULER_HEALTH_PORT', 4002);
  readInteger('PG_POOL_MAX', 10, 1, 100);
  readInteger('WORKFLOW_OWNER_LIMIT', 100, 1, 10000);
  readInteger('EXECUTION_ACTIVE_OWNER_LIMIT', 25, 1, 10000);
  readInteger('WORKER_CONCURRENCY', 5, 1, 32);
  readInteger('WORKER_STEP_PARALLELISM', 16, 1, 100);
  readInteger('WORKER_STALLED_INTERVAL_MS', 30000, 1000, 60000);
  readFlag('SCHEDULER_ENABLED', profile() !== 'production');
  readFlag('API_SIGNUP_ENABLED', profile() !== 'production');
  readFlag('API_TRUST_LOOPBACK_PROXY', false);
  oauthSettings();
  alertSettings();
  getJwtSecret();
  redisPrefix();
  opsSettings();
  readApiRateLimits();
  if (dashboardEnabled() && !existsSync(path.resolve(__dirname, '../dist/dashboard/dashboard/index.html'))) {
    throw new Error('Dashboard assets are missing');
  }
  const pool = new Pool({ connectionString: getDatabaseUrl(), connectionTimeoutMillis: 4000, statement_timeout: 10000 });
  const redis = new Redis({ ...redisOptions(), lazyConnect: true, connectTimeout: 4000, commandTimeout: 4000,
    retryStrategy: () => null });
  redis.on('error', () => {});
  try {
    const [pg, broker] = await Promise.allSettled([
      pool.query('SELECT 1').then(() => dependenciesOnly ? null : runMigrations(pool)),
      redis.connect().then(() => redis.ping())
    ]);
    console.log(JSON.stringify({ profile: profile(), postgres: pg.status === 'fulfilled' ? 'ready' : 'unavailable_or_invalid_schema',
      redis: broker.status === 'fulfilled' && broker.value === 'PONG' ? 'ready' : 'unavailable',
      pending_migrations: pg.status === 'fulfilled' && pg.value ? pg.value.pending.length : null }));
    if (pg.status !== 'fulfilled' || broker.status !== 'fulfilled' || broker.value !== 'PONG' || pg.value?.pending.length) {
      process.exitCode = 1;
    }
  } finally {
    redis.disconnect();
    await pool.end();
  }
}
main().catch(() => {
  console.error('Preflight failed. Check deployment settings and prerequisite files.');
  process.exitCode = 1;
});
