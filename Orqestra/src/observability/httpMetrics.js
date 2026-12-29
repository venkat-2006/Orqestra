const logger = require('./logger');

const boundaries = [0.005, 0.025, 0.1, 0.25, 1, 5];

function observeHttp(app) {
  const requests = new Map();
  const buckets = boundaries.map(() => 0);
  let count = 0;
  let sum = 0;
  app.addHook('onResponse', async (req, reply) => {
    const status = reply.statusCode;
    const route = req.routeOptions.url ?? 'unmatched';
    const key = status === 429 ? '429' : `${Math.floor(status / 100)}xx`;
    const seconds = reply.elapsedTime / 1000;
    requests.set(key, (requests.get(key) ?? 0) + 1);
    count++;
    sum += seconds;
    for (const [index, boundary] of boundaries.entries()) if (seconds <= boundary) buckets[index]++;
    if (status >= 500) logger.warn({ requestId: req.id, route, statusCode: status, durationMs: reply.elapsedTime }, 'API request failed');
  });
  return () => ({ requests, buckets, count, sum });
}

function prometheus(http, status) {
  const lines = ['# TYPE orqestra_http_requests_total counter'];
  const add = (metric, value, label = '') => {
    if (Number.isFinite(value)) lines.push(`${metric}${label} ${value}`);
  };
  for (const [outcome, value] of http.requests) add('orqestra_http_requests_total', value, `{outcome="${outcome}"}`);
  add('orqestra_http_rate_limit_rejections_total', http.requests.get('429') ?? 0);
  lines.push('# TYPE orqestra_http_request_duration_seconds histogram');
  for (const [index, boundary] of boundaries.entries()) add('orqestra_http_request_duration_seconds_bucket', http.buckets[index], `{le="${boundary}"}`);
  add('orqestra_http_request_duration_seconds_bucket', http.count, '{le="+Inf"}');
  add('orqestra_http_request_duration_seconds_sum', http.sum);
  add('orqestra_http_request_duration_seconds_count', http.count);
  add('orqestra_observation_available', Number(Boolean(status.postgres)), '{source="postgres"}');
  add('orqestra_observation_available', Number(Boolean(status.queues && status.heartbeats)), '{source="redis"}');
  for (const [section, values] of Object.entries(status.postgres ?? {})) {
    for (const [name, value] of Object.entries(values ?? {})) add(`orqestra_${section}_${name}`, value);
  }
  for (const [queue, counts] of Object.entries(status.queues ?? {})) {
    for (const [state, value] of Object.entries(counts)) add('orqestra_queue_jobs', value, `{queue="${queue}",state="${state}"}`);
  }
  for (const [role, service] of Object.entries(status.heartbeats?.services ?? {})) {
    add('orqestra_service_up', Number(['ready', 'paused'].includes(service.state)), `{role="${role}"}`);
    add('orqestra_service_last_seen_seconds', service.last_seen_age_ms === null ? null : service.last_seen_age_ms / 1000, `{role="${role}"}`);
    add('orqestra_service_stalls_observed', service.stalls, `{role="${role}"}`);
    add('orqestra_service_failures_observed', service.failures, `{role="${role}"}`);
  }
  return lines.join('\n') + '\n';
}

module.exports = { observeHttp, prometheus };
