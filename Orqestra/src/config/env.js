require('dotenv').config({ quiet: true });

function readPort(name, fallback) {
  const value = process.env[name] ?? String(fallback ?? '');
  if (!/^\d+$/.test(value) || Number(value) < 1 || Number(value) > 65535) {
    throw new Error(`${name} must be a port between 1 and 65535`);
  }
  return Number(value);
}

function getDatabaseUrl() {
  const value = process.env.DATABASE_URL;
  const url = URL.canParse(value) ? new URL(value) : null;
  if (!url || !['postgres:', 'postgresql:'].includes(url.protocol) ||
      !url.hostname || url.pathname.length < 2) {
    throw new Error('DATABASE_URL must be a PostgreSQL URL with a host and database');
  }
  return value;
}

function getJwtSecret() {
  const value = process.env.JWT_SECRET;
  if (!value?.trim()) {
    throw new Error('JWT_SECRET is required');
  }
  return value;
}

module.exports = { readPort, getDatabaseUrl, getJwtSecret };
