const axios = require('axios');
const http = require('node:http');
const https = require('node:https');
const { createHash } = require('node:crypto');
const ActionError = require('./ActionError');
const { allowedUrl, lookupPublicAddress } = require('./httpPolicy');
const providerRequest = require('./providerRequest');

const httpAgent = new http.Agent({ keepAlive: false });
const httpsAgent = new https.Agent({ keepAlive: false, rejectUnauthorized: true });
const methods = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']);
const maxBodyBytes = 1024 * 1024;

const idempotentEndpoints = new Map();
for (const entry of (process.env.HTTP_IDEMPOTENT_ENDPOINTS || '').split(',')) {
  if (!entry.trim()) continue;
  const match = /^(\S+)\s+(\S+)(?:\s+([A-Za-z0-9._-]{1,64}))?$/.exec(entry.trim());
  try {
    const method = match?.[1].toUpperCase();
    const url = allowedUrl(match?.[2]);
    if (!methods.has(method) || url.protocol !== 'https:' || url.search || url.hash) throw new Error();
    const endpoint = `${method} ${url.href}`;
    if (idempotentEndpoints.has(endpoint)) throw new Error();
    const revision = match[3] || 'v1';
    idempotentEndpoints.set(endpoint, createHash('sha256').update(endpoint + '\n' + revision).digest('hex'));
  } catch {
    throw new Error('HTTP_IDEMPOTENT_ENDPOINTS must contain approved HTTPS methods and URLs without queries or fragments');
  }
}

function prepare(step) {
  const url = allowedUrl(step.url);
  const method = String(step.method || 'GET').toUpperCase();
  const timeout = step.timeout ?? 10000;
  if (!methods.has(method)) throw new ActionError('Unsupported HTTP method');
  if (!Number.isInteger(timeout) || timeout < 1 || timeout > 30000) {
    throw new ActionError('HTTP timeout must be between 1 and 30000 milliseconds');
  }
  return { url, method, timeout, provider: providerRequest(step, url, method),
    contractId: step.credential ? undefined : idempotentEndpoints.get(`${method} ${url.href}`) };
}

async function httpAction(step, { idempotencyKey, bearerCredential } = {}) {
  const { url, method, timeout, provider, contractId } = prepare(step);
  if (idempotencyKey && !contractId) {
    throw new ActionError('HTTP idempotency contract is unavailable');
  }
  if (step.credential && (!bearerCredential || url.protocol !== 'https:')) throw new ActionError('HTTP credential unavailable');
  const discord = provider?.mode === 'discord-webhook';
  if (discord) {
    if (!/^[A-Za-z0-9_-]{16,512}$/.test(bearerCredential)) throw new ActionError('Invalid Discord webhook credential');
    url.pathname += '/' + bearerCredential;
    url.searchParams.set('wait', 'true');
  }

  try {
    const response = await axios({
      adapter: 'http',
      method,
      url: url.href,
      data: provider?.body ?? step.body ?? {},
      headers: {
        ...(idempotencyKey && { 'Idempotency-Key': idempotencyKey }),
        ...(bearerCredential && !discord && { Authorization: 'Bearer ' + bearerCredential })
      },
      timeout,
      signal: AbortSignal.timeout(timeout),
      proxy: false,
      maxRedirects: 0,
      maxBodyLength: maxBodyBytes,
      maxContentLength: maxBodyBytes,
      lookup: lookupPublicAddress,
      httpAgent,
      httpsAgent
    });

    // Authenticated upstreams can reflect request headers in any encoding.
    if (provider?.mode === 'slack-message' && response.data?.ok !== true) {
      throw new ActionError('Slack did not acknowledge the notification');
    }
    return bearerCredential ? { status: response.status } : { status: response.status, data: response.data };
  } catch (err) {
    if (err instanceof ActionError) throw err;
    if (err.cause instanceof ActionError) throw err.cause;
    const status = err.response?.status;
    if (Number.isInteger(status)) {
      const failure = new ActionError(`HTTP request returned status ${status}`, bearerCredential ? undefined : { cause: err });
      failure.retryable = [408, 425, 429].includes(status) || status >= 500;
      if (provider && bearerCredential && status === 429) {
        failure.providerRateLimited = true;
        const retryAfter = String(err.response.headers?.['retry-after'] ?? '');
        const delay = /^\d+$/.test(retryAfter) ? Number(retryAfter) : Math.ceil((Date.parse(retryAfter) - Date.now()) / 1000);
        if (delay > 0) failure.providerRetryAfter = Math.min(delay, 3601);
      }
      throw failure;
    }
    if (['ECONNABORTED', 'ETIMEDOUT', 'ERR_CANCELED'].includes(err.code)) {
      throw new ActionError('HTTP request timed out', { cause: err });
    }
    throw new ActionError('HTTP request failed', { cause: err });
  }
}

module.exports = httpAction;
module.exports.prepare = prepare;
