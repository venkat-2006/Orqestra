export class RequestError extends Error {
  constructor(status, message, retryAfter) {
    super(message);
    this.status = status;
    this.retryAfter = retryAfter;
  }
}

export async function request(path, { token, method = 'GET', data, key, signal, raw } = {}) {
  const response = await fetch(path, {
    method, redirect: 'error', credentials: 'same-origin',
    headers: {
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
      ...(data !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(key ? { 'Idempotency-Key': key } : {})
    },
    body: data === undefined ? undefined : JSON.stringify(data),
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(12000)]) : AbortSignal.timeout(12000)
  });
  if (!response.ok) {
    const details = await response.json().catch(() => null);
    throw new RequestError(response.status, details?.error || 'Request failed (HTTP ' + response.status + ')',
      response.headers.get('Retry-After'));
  }
  return raw ? response.text() : response.json();
}

export function errorText(error) {
  if (error.retryAfter) return error.message + ' Retry after ' + error.retryAfter + 's.';
  if (error.name === 'TimeoutError') return 'The request timed out.';
  if (error instanceof TypeError) return 'The API could not be reached.';
  return error.message;
}

export function runWorkflow(user, workflow, send, storage = globalThis.sessionStorage) {
  const slot = 'orqestra:run:' + user + ':' + workflow;
  const previous = storage.getItem(slot);
  const key = previous || crypto.randomUUID();
  storage.setItem(slot, key);
  return send('/executions/' + workflow + '/trigger', { method: 'POST', key }).then(receipt => {
    storage.removeItem(slot);
    return receipt;
  }, error => {
    if (error.status && error.status < 500 && ![401, 429].includes(error.status)) storage.removeItem(slot);
    throw error;
  });
}
