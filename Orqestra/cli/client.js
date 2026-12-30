const { originOf, idOf, SAFE_KEY } = require('../sdk/validation');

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
    if (typeof body?.error === 'string') for (const credential of [token, data?.password, data?.value]) {
      if (credential) body.error = body.error.replaceAll(credential, '[redacted]');
    }
    throw new ApiError(res.status, body, res.headers.get('Retry-After'));
  }
  return res.status === 204 ? { revoked: true } : raw ? res.text() : res.json();
}

module.exports = { request, originOf, idOf, SAFE_KEY, ApiError, safeText };
