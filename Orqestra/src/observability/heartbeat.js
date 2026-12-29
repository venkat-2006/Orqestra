const { randomUUID } = require('node:crypto');
const { createBoundedRedis } = require('../queue/boundedRedis');
const { redisPrefix } = require('../queue/redisConfig');

const roles = ['api', 'worker', 'scheduler', 'dispatcher', 'reconciler', 'dlq'];
const period = 5000;
const staleAfter = 20000;
const heartbeatPrefix = () => `orqestra:ops:v1:${redisPrefix()}:heartbeat:`;

function startHeartbeat(role, probe, redis = createBoundedRedis(), ownsConnection = true) {
  const key = `${heartbeatPrefix()}${role}:${randomUUID()}`;
  const counters = { stalls: 0, failures: 0 };
  let pending;
  const publish = () => {
    if (pending || redis.status !== 'ready') return;
    pending = Promise.resolve().then(() => redis.set(key, JSON.stringify({ role, at: Date.now(),
      ...probe(), ...counters }), 'PX', 120000)).catch(() => {}).finally(() => { pending = undefined; });
  };
  const timer = setInterval(publish, period).unref();
  redis.on('ready', publish);
  publish();
  return {
    stalled() { counters.stalls++; },
    failure() { counters.failures++; },
    async close() {
      clearInterval(timer);
      redis.off('ready', publish);
      await pending;
      if (redis.status === 'ready') await redis.del(key).catch(() => {});
      if (ownsConnection) redis.disconnect();
    }
  };
}

function summarizeHeartbeats(samples, now = Date.now()) {
  return Object.fromEntries(roles.map(role => {
    const entries = samples.filter(sample => sample?.role === role && Number.isFinite(sample.at));
    const fresh = entries.filter(sample => sample.at <= now + 1000 && now - sample.at <= staleAfter);
    const newest = entries.reduce((latest, sample) => Math.max(latest, sample.at), 0);
    const ready = fresh.filter(sample => sample.state === 'ready').length;
    const paused = fresh.filter(sample => sample.state === 'paused').length;
    return [role, { state: ready ? 'ready' : paused ? 'paused' : fresh.length ? 'degraded' : entries.length ? 'stale' : 'missing',
      ready, paused, degraded: fresh.length - ready - paused, stale: entries.length - fresh.length,
      last_seen_age_ms: newest ? Math.max(0, now - newest) : null,
      stalls: fresh.reduce((n, sample) => n + (Number.isSafeInteger(sample.stalls) ? sample.stalls : 0), 0),
      failures: fresh.reduce((n, sample) => n + (Number.isSafeInteger(sample.failures) ? sample.failures : 0), 0) }];
  }));
}

async function readHeartbeats(redis) {
  let cursor = '0';
  const keys = new Set();
  for (let pass = 0; pass < 12; pass++) {
    const page = await redis.scan(cursor, 'MATCH', heartbeatPrefix() + '*', 'COUNT', 256);
    cursor = page[0];
    for (const key of page[1]) if (keys.size < 100) keys.add(key);
    if (cursor === '0' || keys.size === 100) break;
  }
  const values = keys.size ? await redis.mget(...keys) : [];
  const samples = values.flatMap(value => {
    if (!value || value.length > 1024) return [];
    try { return [JSON.parse(value)]; } catch { return []; }
  });
  return { services: summarizeHeartbeats(samples), partial: cursor !== '0' || keys.size === 100 };
}

module.exports = { startHeartbeat, summarizeHeartbeats, readHeartbeats, staleAfter };
