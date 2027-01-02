export class RequestError extends Error {
  constructor(status, message, retryAfter) {
    super(message);
    this.status = status;
    this.retryAfter = retryAfter;
  }
}

export async function request(path, { token, method = 'GET', data, key, signal, raw, revision } = {}) {
  // Keep bearer and operator credentials bound to this installation.
  const origin = globalThis.location.origin;
  const url = new URL(path, origin);
  if (url.origin !== origin || url.username || url.password) {
    throw new TypeError('The API URL must be on this Orqestra instance.');
  }
  const response = await fetch(url.href, {
    method, redirect: 'error', credentials: 'same-origin',
    headers: {
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
      ...(data !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(key ? { 'Idempotency-Key': key } : {}),
      ...(revision ? { 'If-Workflow-Revision': revision } : {})
    },
    body: data === undefined ? undefined : JSON.stringify(data),
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(12000)]) : AbortSignal.timeout(12000)
  });
  if (!response.ok) {
    const details = await response.json().catch(() => null);
    throw new RequestError(response.status, details?.error || 'Request failed (HTTP ' + response.status + ')',
      response.headers.get('Retry-After'));
  }
  return response.status === 204 ? null : raw ? response.text() : response.json();
}

export function errorText(error) {
  if (error.retryAfter) return error.message + ' Retry after ' + error.retryAfter + 's.';
  if (error.name === 'TimeoutError') return 'The request timed out.';
  if (error instanceof TypeError) return 'The API could not be reached.';
  return error.message;
}

export function runWorkflow(user, workflow, send, storage = globalThis.sessionStorage, inputs) {
  const slot = 'orqestra:run:' + user + ':' + workflow;
  const previous = storage.getItem(slot);
  const key = previous || crypto.randomUUID();
  storage.setItem(slot, key);
  return send('/executions/' + workflow + '/trigger', { method: 'POST', key, ...(inputs && { data: { inputs } }) }).then(receipt => {
    storage.removeItem(slot);
    return receipt;
  }, error => {
    if (error.status && error.status < 500 && ![401, 429].includes(error.status) &&
        !(previous && [400, 409].includes(error.status))) storage.removeItem(slot);
    throw error;
  });
}
