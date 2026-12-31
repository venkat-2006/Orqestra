const { originOf, idOf, SAFE_KEY } = require('./validation');
const { setTimeout: pause } = require('node:timers/promises');

const errorMessages = {
  400: 'The request failed validation',
  401: 'A valid Orqestra credential is required',
  403: 'The credential does not grant this permission',
  404: 'The requested resource was not found',
  409: 'The request conflicts with existing state',
  412: 'The saved workflow revision has changed',
  428: 'A current workflow revision is required',
  429: 'The request exceeded an admission or rate limit',
  503: 'Orqestra is temporarily unavailable'
};

class OrqestraApiError extends Error {
  constructor(status, retryAfter) {
    super('HTTP ' + status + ': ' + (errorMessages[status] ?? 'Orqestra request failed'));
    this.name = 'OrqestraApiError';
    this.status = status;
    const seconds = retryAfter && /^\d+$/.test(retryAfter) && Number(retryAfter);
    this.retryAfterSeconds = Number.isSafeInteger(seconds) ? seconds : null;
  }
}

class OrqestraClient {
  #origin;
  #token;
  #timeoutMs;

  constructor({ origin, token, apiKey, timeoutMs = 12000 }) {
    this.#origin = originOf(origin);
    if (apiKey !== undefined) {
      if (token !== undefined || typeof apiKey !== 'string' ||
          !/^oqk_[a-f0-9-]{36}\.[A-Za-z0-9_-]{43}$/.test(apiKey)) {
        throw new TypeError('Expected one valid developer API key');
      }
      token = apiKey;
    }
    if (token !== undefined && (typeof token !== 'string' || !/^[\x21-\x7e]{1,8192}$/.test(token))) {
      throw new TypeError('Expected a nonempty bearer credential');
    }
    if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 120000) {
      throw new RangeError('timeoutMs must be between 1 and 120000');
    }
    this.#token = token;
    this.#timeoutMs = timeoutMs;
  }

  async #send(route, { method = 'GET', data, key, revision, signal, publicRequest = false } = {}) {
    const timeout = AbortSignal.timeout(this.#timeoutMs);
    const response = await fetch(this.#origin + route, {
      method, redirect: 'error', credentials: 'omit', cache: 'no-store',
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      headers: {
        Accept: 'application/json',
        ...(!publicRequest && this.#token && { Authorization: 'Bearer ' + this.#token }),
        ...(data !== undefined && { 'Content-Type': 'application/json' }),
        ...(key !== undefined && { 'Idempotency-Key': key }),
        ...(revision !== undefined && { 'If-Workflow-Revision': revision })
      },
      body: data === undefined ? undefined : JSON.stringify(data)
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      throw new OrqestraApiError(response.status, response.headers.get('Retry-After'));
    }
    return response.json();
  }

  health({ signal } = {}) {
    return this.#send('/health', { signal, publicRequest: true });
  }

  getWorkflow(id, { signal } = {}) {
    return this.#send('/workflows/' + idOf(id), { signal });
  }

  importWorkflow({ format, document }, { signal } = {}) {
    if (!['json', 'yaml'].includes(format) || typeof document !== 'string' || document.length > 262144) {
      throw new TypeError('Expected a JSON or YAML workflow document of at most 262144 characters');
    }
    return this.#send('/workflows/import', { method: 'POST', data: { format, document }, signal });
  }

  replaceWorkflow(id, definition, { revision, signal }) {
    if (typeof revision !== 'string' || !/^[a-f0-9]{64}$/.test(revision)) {
      throw new TypeError('A current saved workflow revision token is required');
    }
    return this.#send('/workflows/' + idOf(id), { method: 'PUT', data: definition, revision, signal });
  }

  triggerWorkflow(id, { idempotencyKey, inputs, signal }) {
    if (typeof idempotencyKey !== 'string' || !SAFE_KEY.test(idempotencyKey)) {
      throw new TypeError('A valid idempotency key is required');
    }
    return this.#send('/executions/' + idOf(id) + '/trigger', {
      method: 'POST', data: inputs === undefined ? undefined : { inputs }, key: idempotencyKey, signal
    });
  }

  getExecution(id, { signal } = {}) {
    return this.#send('/executions/' + idOf(id), { signal });
  }

  async waitForExecution(id, { signal, intervalMs = 1000, deadlineMs = 60000 } = {}) {
    idOf(id);
    if (!Number.isInteger(intervalMs) || intervalMs < 250 || intervalMs > 30000 ||
        !Number.isInteger(deadlineMs) || deadlineMs < intervalMs || deadlineMs > 600000) {
      throw new RangeError('Execution polling requires 250–30000 ms intervals and a deadline up to 600000 ms');
    }
    const deadline = AbortSignal.timeout(deadlineMs);
    const combined = signal ? AbortSignal.any([signal, deadline]) : deadline;
    try {
      while (true) {
        const detail = await this.getExecution(id, { signal: combined });
        if (['success', 'failed'].includes(detail.execution?.status)) return detail;
        if (!['pending', 'queued', 'running'].includes(detail.execution?.status)) {
          throw new TypeError('Unexpected Orqestra execution status');
        }
        await pause(intervalMs, undefined, { signal: combined });
      }
    } catch (error) {
      if (combined.aborted) throw combined.reason;
      throw error;
    }
  }
}

exports.OrqestraClient = OrqestraClient;
exports.OrqestraApiError = OrqestraApiError;
