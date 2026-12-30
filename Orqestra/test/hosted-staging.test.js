const assert = require('node:assert/strict');
const { test } = require('node:test');
const { checkHostedStaging } = require('../src/config/env');

test('hosted staging rejects open signup, scheduling, recovery, outbound HTTP and missing quota', () => {
  const staging = { ORQESTRA_HOSTED_STAGING: 'true', ORQESTRA_PROFILE: 'production', EXECUTION_DAILY_QUOTA: '25' };
  assert.doesNotThrow(() => checkHostedStaging(staging));
  for (const [key, value] of Object.entries({
    ORQESTRA_PROFILE: 'development',
    EXECUTION_DAILY_QUOTA: '0',
    API_SIGNUP_ENABLED: 'true',
    SCHEDULER_ENABLED: 'true',
    OPS_RECOVERY_ENABLED: 'true',
    HTTP_ALLOWED_ORIGINS: 'https://example.test'
  })) {
    assert.throws(() => checkHostedStaging({ ...staging, [key]: value }), /Hosted staging requires production/);
  }
  assert.doesNotThrow(() => checkHostedStaging({ API_SIGNUP_ENABLED: 'true' }));
});
