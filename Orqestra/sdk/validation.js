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
  if (!['string', 'number'].includes(typeof value) || !SAFE_ID.test(value) || Number(value) > 2147483647) {
    throw new Error('Expected a positive numeric ID');
  }
  return Number(value);
}

module.exports = { originOf, idOf, SAFE_KEY };
