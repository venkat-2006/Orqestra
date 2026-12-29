const { isIP } = require('node:net');
const { readPort, readFlag, profile } = require('../config/env');

function redisOptions() {
  const host = process.env.REDIS_HOST ?? '127.0.0.1';
  if (!isIP(host) && !/^[a-z0-9.-]+$/i.test(host)) throw new Error('REDIS_HOST must be a hostname or IP');
  const password = process.env.REDIS_PASSWORD || undefined;
  if (profile() === 'production' && !password?.trim()) throw new Error('Production REDIS_PASSWORD is required');
  const tls = readFlag('REDIS_TLS', false);
  if (tls && isIP(host)) throw new Error('REDIS_TLS requires a certificate hostname');
  return { host, port: readPort('REDIS_PORT', 6380), password, ...(tls ? { tls: { servername: host } } : {}) };
}

function redisPrefix() {
  const prefix = process.env.REDIS_PREFIX ?? 'bull';
  if (!/^[a-z0-9_-]{1,64}$/i.test(prefix)) throw new Error('REDIS_PREFIX must be a valid queue prefix');
  return prefix;
}

module.exports = { redisOptions, redisPrefix };
