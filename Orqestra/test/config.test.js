const assert = require('node:assert/strict');
const { test } = require('node:test');
const { spawnSync } = require('node:child_process');
const { tmpdir } = require('node:os');
const { resolve } = require('node:path');

const src = resolve(__dirname, '../src');
const requireSource = file => 'require(' + JSON.stringify(resolve(src, file)) + ')';

function run(script, env, args = []) {
  return spawnSync(process.execPath, args.length ? args : ['-e', script], {
    cwd: tmpdir(), encoding: 'utf8', timeout: 5000, env: { ...process.env, ...env }
  });
}

test('invalid settings fail before startup and omit supplied values', () => {
  const invalid = 'invalid-config-fixture';
  const cases = [
    ['server.js', { PORT: invalid }, /PORT must be a port/],
    ['server.js', { PORT: '4542', JWT_SECRET: '', DATABASE_URL: 'postgres://test@127.0.0.1/test' }, /JWT_SECRET is required/],
    ['config/db.js', { DATABASE_URL: invalid }, /DATABASE_URL must be a PostgreSQL URL/],
    ['workers/executionWorker.js', { WORKER_HEALTH_PORT: invalid }, /WORKER_HEALTH_PORT must be a port/],
    ['scheduler/schedulerService.js', { SCHEDULER_HEALTH_PORT: invalid }, /SCHEDULER_HEALTH_PORT must be a port/],
    ['observability/logger.js', { LOG_LEVEL: invalid }, /LOG_LEVEL must be a supported Pino level/],
    ['engine/actions/httpPolicy.js', { HTTP_ALLOWED_ORIGINS: 'http://approved.example/' + invalid }, /HTTP_ALLOWED_ORIGINS must contain/]
  ];
  for (const [file, env, message] of cases) {
    const result = run(requireSource(file), env);
    assert.equal(result.status, 1, file);
    assert.match(result.stderr, message);
    assert.doesNotMatch(result.stderr, new RegExp(invalid));
  }
});

test('empty HTTP allowlist denies outbound actions', () => {
  const result = run(
    'const run=' + requireSource('engine/actions/httpAction.js') +
    '; run({url:"http://approved.example"}).then(()=>process.exit(3),err=>process.exit(err.message==="HTTP destination is not allowed"?0:4))',
    { HTTP_ALLOWED_ORIGINS: '' }
  );
  assert.equal(result.status, 0);
});

test('migration CLI does not use the application connection string', () => {
  const result = run('', { MIGRATION_DATABASE_URL: '', DATABASE_URL: 'postgres://test@127.0.0.1/test' },
    [resolve(__dirname, '../scripts/migrate.js'), 'apply']);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /MIGRATION_DATABASE_URL must be a PostgreSQL URL/);
  assert.doesNotMatch(result.stderr, /postgres:\/\//);
});
