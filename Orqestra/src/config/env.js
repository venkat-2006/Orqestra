require('dotenv').config({ quiet: true });

function profile(env = process.env) {
  const value = env.ORQESTRA_PROFILE ?? 'development';
  if (!['development', 'test', 'production'].includes(value)) {
    throw new Error('ORQESTRA_PROFILE must be development, test or production');
  }
  return value;
}

function readFlag(name, fallback, env = process.env) {
  const value = env[name] ?? String(fallback);
  if (value !== 'true' && value !== 'false') throw new Error(name + ' must be true or false');
  return value === 'true';
}

function readInteger(name, fallback, min, max, env = process.env) {
  const value = env[name] ?? String(fallback);
  const number = Number(value);
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(number) || number < min || number > max) {
    throw new Error(name + ' must be an integer between ' + min + ' and ' + max);
  }
  return number;
}

function trustedLoopbackProxy(address, hop) {
  return hop === 0 && ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(address);
}

function readPort(name, fallback) {
  const value = process.env[name] ?? String(fallback ?? '');
  if (!/^\d+$/.test(value) || Number(value) < 1 || Number(value) > 65535) {
    throw new Error(`${name} must be a port between 1 and 65535`);
  }
  return Number(value);
}

function getDatabaseUrl(name = 'DATABASE_URL') {
  checkHostedStaging();
  const value = process.env[name];
  const url = URL.canParse(value) ? new URL(value) : null;
  if (!url || !['postgres:', 'postgresql:'].includes(url.protocol) ||
      !url.hostname || url.pathname.length < 2) {
    throw new Error(`${name} must be a PostgreSQL URL with a host and database`);
  }
  return value;
}

function checkHostedStaging(env = process.env) {
  const runtimeProfile = profile(env);
  if (!readFlag('ORQESTRA_HOSTED_STAGING', false, env)) return;
  if (runtimeProfile !== 'production' ||
    readFlag('API_SIGNUP_ENABLED', false, env) ||
    readFlag('SCHEDULER_ENABLED', false, env) ||
    readFlag('OPS_RECOVERY_ENABLED', false, env) ||
    readFlag('EXECUTION_ALERTS_ENABLED', false, env) ||
    env.HTTP_ALLOWED_ORIGINS?.trim() ||
    !readInteger('EXECUTION_DAILY_QUOTA', 0, 0, 100000, env)) {
    throw new Error('Hosted staging requires production, a daily quota, and disabled signup, cron, operator recovery and outbound HTTP actions');
  }
}

function getJwtSecret() {
  const value = process.env.JWT_SECRET;
  if (!value?.trim()) {
    throw new Error('JWT_SECRET is required');
  }
  if (profile() === 'production' && (Buffer.byteLength(value) < 32 || /^([a-z0-9])\1+$/i.test(value))) {
    throw new Error('Production JWT_SECRET must be a unique secret at least 32 bytes long');
  }
  return value;
}

module.exports = { readPort, readInteger, readFlag, profile, trustedLoopbackProxy, getDatabaseUrl, getJwtSecret, checkHostedStaging };
