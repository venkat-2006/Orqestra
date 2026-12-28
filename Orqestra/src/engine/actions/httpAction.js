const axios = require('axios');
const http = require('node:http');
const https = require('node:https');
const ActionError = require('./ActionError');
const { allowedUrl, lookupPublicAddress } = require('./httpPolicy');

const httpAgent = new http.Agent({ keepAlive: false });
const httpsAgent = new https.Agent({ keepAlive: false, rejectUnauthorized: true });
const methods = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']);
const maxBodyBytes = 1024 * 1024;

async function httpAction(step) {
  const url = allowedUrl(step.url);
  const method = String(step.method || 'GET').toUpperCase();
  const timeout = step.timeout ?? 10000;
  if (!methods.has(method)) throw new ActionError('Unsupported HTTP method');
  if (!Number.isInteger(timeout) || timeout < 1 || timeout > 30000) {
    throw new ActionError('HTTP timeout must be between 1 and 30000 milliseconds');
  }

  try {
    const response = await axios({
      adapter: 'http',
      method,
      url: url.href,
      data: step.body ?? {},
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

    return { status: response.status, data: response.data };
  } catch (err) {
    if (err instanceof ActionError) throw err;
    if (err.cause instanceof ActionError) throw err.cause;
    const status = err.response?.status;
    if (Number.isInteger(status)) {
      throw new ActionError(`HTTP request returned status ${status}`);
    }
    if (['ECONNABORTED', 'ETIMEDOUT', 'ERR_CANCELED'].includes(err.code)) {
      throw new ActionError('HTTP request timed out');
    }
    throw new ActionError('HTTP request failed');
  }
}

module.exports = httpAction;
