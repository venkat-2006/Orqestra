const assert = require('node:assert/strict');
const { test } = require('node:test');
const { readApiRateLimits } = require('../src/config/apiRateLimits');
const { normalizedAccount } = require('../src/plugins/apiRateLimits');

test('API rate policies use independent validated counts and millisecond windows', () => {
  const defaults = readApiRateLimits({});
  assert.deepEqual(defaults.IP, { max: 120, timeWindow: 60000 });
  assert.deepEqual(defaults.SIGNUP_IP, { max: 5, timeWindow: 3600000 });
  assert.deepEqual(defaults.TRIGGER_ADMISSION, { max: 20, timeWindow: 60000 });
  assert.deepEqual(defaults.WEB_ASSET, { max: 180, timeWindow: 60000 });
  const custom = readApiRateLimits({ API_RATE_LOGIN_IP_MAX: '3', API_RATE_LOGIN_IP_WINDOW_MS: '1500' });
  assert.deepEqual(custom.LOGIN_IP, { max: 3, timeWindow: 1500 });
  assert.deepEqual(custom.LOGIN_ACCOUNT, defaults.LOGIN_ACCOUNT);
  for (const value of ['0', '100001', '1.2', '', '1e3', '5\n', 'private-fixture']) {
    assert.throws(() => readApiRateLimits({ API_RATE_IP_MAX: value }), {
      message: 'API_RATE_IP_MAX must be an integer between 1 and 100000'
    });
  }
  assert.throws(() => readApiRateLimits({ API_RATE_HEALTH_WINDOW_MS: '999' }), /API_RATE_HEALTH_WINDOW_MS/);
  assert.throws(() => readApiRateLimits({ API_RATE_TRIGGER_REQUEST_WINDOW_MS: '86400001' }), /API_RATE_TRIGGER_REQUEST_WINDOW_MS/);
});

test('account identity normalization groups case and whitespace without using account existence', () => {
  assert.equal(normalizedAccount('  Login.User@EXAMPLE.TEST '), 'login.user@example.test');
  assert.equal(normalizedAccount('Key@example.test'), 'key@example.test');
});
