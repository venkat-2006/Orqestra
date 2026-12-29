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

test('production profile rejects weak settings and trusts only one explicit loopback proxy hop', () => {
  const { profile, readFlag, readInteger, trustedLoopbackProxy } = require('../src/config/env');
  assert.equal(profile({}), 'development');
  assert.equal(profile({ ORQESTRA_PROFILE: 'test' }), 'test');
  assert.throws(() => profile({ ORQESTRA_PROFILE: 'typo' }), /ORQESTRA_PROFILE/);
  assert.throws(() => readFlag('SIGNUP', false, { SIGNUP: '1' }), /SIGNUP/);
  assert.throws(() => readInteger('WORKER_CONCURRENCY', 5, 1, 32, { WORKER_CONCURRENCY: '33' }), /WORKER_CONCURRENCY/);
  assert.ok(trustedLoopbackProxy('127.0.0.1', 0));
  assert.ok(!trustedLoopbackProxy('127.0.0.1', 1));
  assert.ok(!trustedLoopbackProxy('192.0.2.22', 0));
  const secrets = run(requireSource('config/env.js') + '.getJwtSecret()', {
    ORQESTRA_PROFILE: 'production', JWT_SECRET: 'short'
  });
  assert.equal(secrets.status, 1);
  assert.match(secrets.stderr, /Production JWT_SECRET/);
  const redis = run(requireSource('queue/redisConfig.js') + '.redisOptions()', {
    ORQESTRA_PROFILE: 'production', REDIS_PASSWORD: ''
  });
  assert.equal(redis.status, 1);
  assert.match(redis.stderr, /Production REDIS_PASSWORD/);
});

test('migration CLI does not use the application connection string', () => {
  const result = run('', { MIGRATION_DATABASE_URL: '', DATABASE_URL: 'postgres://test@127.0.0.1/test' },
    [resolve(__dirname, '../scripts/migrate.js'), 'apply']);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /MIGRATION_DATABASE_URL must be a PostgreSQL URL/);
  assert.doesNotMatch(result.stderr, /postgres:\/\//);
});

test('checkpoint HTTP keys are sent only under an exact configured method and URL contract', () => {
  const axios = require.resolve('axios');
  const script = [
    "const assert = require('node:assert/strict');",
    "let calls = 0;",
    "require.cache[" + JSON.stringify(axios) + "] = { exports: async options => {",
    "  calls++; assert.equal(options.headers['Idempotency-Key'], 'fixture-key'); return { status: 200 };",
    "}};",
    "const action=" + requireSource('engine/actions/httpAction.js') + ";",
    "const step = { method: 'POST', url: 'https://approved.example/actions' };",
    "(async () => {",
    " await action(step, { idempotencyKey:'fixture-key' });",
    " for (const edit of [{ method:'PUT' }, { url:step.url+'?other=true' }]) {",
    "   await assert.rejects(action({ ...step,...edit }, { idempotencyKey:'fixture-key' }), /contract/);",
    " }",
    " assert.equal(calls, 1);",
    "})().catch(() => { process.exitCode=1; });"
  ].join('\n');
  const result = run(script, {
    HTTP_ALLOWED_ORIGINS: 'https://approved.example',
    HTTP_IDEMPOTENT_ENDPOINTS: 'POST https://approved.example/actions'
  });
  assert.equal(result.status, 0);
});
