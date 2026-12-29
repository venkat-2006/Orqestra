const SAFE_ID = /^[1-9]\d{0,9}$/;
const SAFE_KEY = /^[A-Za-z0-9._~-]{1,128}$/;

function originOf(value) {
  const url = new URL(value);
  const local = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
  if (url.username || url.password || url.search || url.hash || url.pathname !== '/' ||
    !(url.protocol === 'https:' || (url.protocol === 'http:' && local))) {
    throw new Error('API must be an HTTPS origin or loopback HTTP origin without credentials or a path');
  }
  return url.origin;
}

function idOf(value) {
  if (!SAFE_ID.test(value) || Number(value) > 2147483647) throw new Error('Expected a positive numeric ID');
  return Number(value);
}

function safeText(value) {
  return Array.from(value).filter(character => {
    const code = character.charCodeAt(0);
    return code >= 32 && (code < 127 || code > 159) && !(code >= 0x202a && code <= 0x202e) &&
      !(code >= 0x2066 && code <= 0x2069);
  }).join('').slice(0, 240);
}

class ApiError extends Error {
  constructor(status, body, retryAfter) {
    const reason = typeof body?.error === 'string' ? safeText(body.error) : 'Request failed';
    super('HTTP ' + status + ': ' + reason + (retryAfter && /^\d+$/.test(retryAfter) ? ' (retry after ' + retryAfter + 's)' : ''));
    this.status = status;
  }
}

async function request(origin, route, { token, method = 'GET', data, key, raw, revision } = {}) {
  const res = await fetch(origin + route, {
    method,
    redirect: 'error',
    signal: AbortSignal.timeout(12000),
    headers: {
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
      ...(data !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(key ? { 'Idempotency-Key': key } : {}),
      ...(revision ? { 'If-Workflow-Revision': revision } : {})
    },
    body: data === undefined ? undefined : JSON.stringify(data)
  });
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    if (typeof body?.error === 'string') for (const credential of [token, data?.password]) {
      if (credential) body.error = body.error.replaceAll(credential, '[redacted]');
    }
    throw new ApiError(res.status, body, res.headers.get('Retry-After'));
  }
  return raw ? res.text() : res.json();
}

module.exports = { request, originOf, idOf, SAFE_KEY, ApiError, safeText };
