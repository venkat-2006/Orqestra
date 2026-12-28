const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const { mkdtempSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');
const { test } = require('node:test');

const scanner = resolve(__dirname, '../scripts/scan-secrets.js');

test('staged scanner distinguishes URL guard logic from literal passwords', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'orqestra-scan-test-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) => spawnSync('git', args, { cwd, encoding: 'utf8' });
  const scan = () => spawnSync(process.execPath, [scanner, 'staged'], { cwd, encoding: 'utf8' });
  assert.equal(git('init', '-q').status, 0);

  writeFileSync(join(cwd, 'guard.js'), [
    "const rejected = url.username !== 'temporary_role' || !url.password;",
    "const missingPort = !url.password || !url.port || url.port === '5432';",
    "const wrongType = typeof input?.password !== 'string';",
    'url.password = disposablePassword;'
  ].join('\n'));
  assert.equal(git('add', '--', 'guard.js').status, 0);
  assert.equal(scan().status, 0);

  const fixture = JSON.stringify(randomBytes(12).toString('hex'));
  const templateLiteral = JSON.parse(fixture);
  const property = ['url', 'password'].join('.');
  const bracketProperty = 'url[' + JSON.stringify('password') + ']';
  writeFileSync(join(cwd, 'literals.js'), [
    property + ' = ' + fixture + ';',
    'if (' + bracketProperty + ' !== ' + fixture + ') throw new Error();',
    'const connection = `postgresql://${role}:' + templateLiteral + '@127.0.0.1/test`;'
  ].join('\n'));
  assert.equal(git('add', '--', 'literals.js').status, 0);
  const blocked = scan();
  assert.equal(blocked.status, 1);
  for (const expected of [
    'literals.js:1 [literal URL password property]',
    'literals.js:2 [literal URL password property]',
    'literals.js:3 [embedded URL credential]'
  ]) {
    assert.equal(blocked.stdout.includes(expected), true, expected);
  }
  assert.equal((blocked.stdout + blocked.stderr).includes(templateLiteral), false, 'The scan must redact credential values');
  assert.equal(blocked.stdout.includes('guard.js:'), false);
});
