const { createHash, createPublicKey, timingSafeEqual } = require('node:crypto');
const jwt = require('jsonwebtoken');

const providers = {
  github: {
    authorize: 'https://github.com/login/oauth/authorize',
    token: 'https://github.com/login/oauth/access_token',
    user: 'https://api.github.com/user',
    scope: 'read:user'
  },
  google: {
    authorize: 'https://accounts.google.com/o/oauth2/v2/auth',
    token: 'https://oauth2.googleapis.com/token',
    keys: 'https://www.googleapis.com/oauth2/v3/certs',
    scope: 'openid'
  }
};
const names = Object.keys(providers);
const tokenPattern = /^[A-Za-z0-9_-]{43}$/;
const digest = value => createHash('sha256').update(value).digest();
const same = (left, right) => typeof left === 'string' && typeof right === 'string' &&
  timingSafeEqual(digest(left), digest(right));

function settings(env = process.env) {
  const configured = Object.fromEntries(names.flatMap(name => {
    const prefix = 'OAUTH_' + name.toUpperCase();
    const id = env[prefix + '_CLIENT_ID'];
    const secret = env[prefix + '_CLIENT_SECRET'];
    if (id === undefined && secret === undefined) return [];
    if (!id || !secret || !/^[!-~]{1,512}$/.test(id) || !/^[!-~]{1,512}$/.test(secret)) {
      throw new Error(prefix + ' requires valid client credentials');
    }
    return [[name, { id, secret }]];
  }));
  if (!Object.keys(configured).length) return null;
  const url = URL.canParse(env.OAUTH_PUBLIC_ORIGIN) && new URL(env.OAUTH_PUBLIC_ORIGIN);
  if (!url || url.href !== url.origin + '/' ||
      (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)))) {
    throw new Error('OAUTH_PUBLIC_ORIGIN must be an HTTPS origin or an HTTP loopback origin');
  }
  return { origin: url.origin, secure: url.protocol === 'https:', configured };
}

const redirectUri = (origin, provider) => origin + '/auth/oauth/' + provider + '/callback';

function authorizationUrl(provider, config, attempt) {
  const meta = providers[provider];
  const url = new URL(meta.authorize);
  url.search = new URLSearchParams({
    response_type: 'code', client_id: config.configured[provider].id, scope: meta.scope,
    redirect_uri: redirectUri(config.origin, provider), state: attempt.state,
    code_challenge: digest(attempt.verifier).toString('base64url'), code_challenge_method: 'S256',
    ...(provider === 'google' && { nonce: attempt.nonce, prompt: 'select_account' })
  });
  return url.href;
}

async function request(fetcher, url, options) {
  const response = await fetcher(url, { ...options, redirect: 'error', signal: AbortSignal.timeout(7500) });
  if (!response.ok || !response.body) throw new Error('OAuth provider request failed');
  const reader = response.body.getReader();
  const chunks = [];
  let bytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > 128 * 1024) throw new Error('OAuth provider response exceeded its limit');
      chunks.push(value);
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } finally {
    await reader.cancel().catch(() => {});
  }
}

async function exchange(provider, config, attempt, code, fetcher = fetch) {
  const meta = providers[provider];
  const client = config.configured[provider];
  const tokens = await request(fetcher, meta.token, {
    method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'authorization_code', code, code_verifier: attempt.verifier,
      redirect_uri: redirectUri(config.origin, provider), client_id: client.id, client_secret: client.secret })
  });
  if (provider === 'github') {
    if (typeof tokens.access_token !== 'string' || !/^[!-~]{1,4096}$/.test(tokens.access_token)) throw new Error('Invalid OAuth response');
    const user = await request(fetcher, meta.user, { headers: {
      Accept: 'application/vnd.github+json', Authorization: 'Bearer ' + tokens.access_token, 'User-Agent': 'Orqestra'
    } });
    if (!Number.isSafeInteger(user.id) || user.id < 1) throw new Error('Missing provider identity');
    return String(user.id);
  }
  const raw = tokens.id_token;
  if (typeof raw !== 'string' || raw.length > 16000) throw new Error('Missing identity token');
  const decoded = jwt.decode(raw, { complete: true });
  if (decoded?.header.alg !== 'RS256' || typeof decoded.header.kid !== 'string') throw new Error('Unsupported identity token');
  const { keys } = await request(fetcher, meta.keys);
  const key = keys?.find(item => item.kid === decoded.header.kid && item.kty === 'RSA' &&
    (!item.use || item.use === 'sig') && (!item.alg || item.alg === 'RS256'));
  if (!key) throw new Error('Missing identity verification key');
  const claims = jwt.verify(raw, createPublicKey({ key, format: 'jwk' }), {
    algorithms: ['RS256'], audience: client.id, issuer: ['https://accounts.google.com', 'accounts.google.com'],
    maxAge: '10m', clockTolerance: 20
  });
  if (!Number.isInteger(claims.exp) || !same(claims.nonce, attempt.nonce) ||
      (claims.azp !== undefined && claims.azp !== client.id) ||
      (Array.isArray(claims.aud) && claims.aud.length > 1 && claims.azp !== client.id) ||
      typeof claims.sub !== 'string' || !/^[!-~]{1,255}$/.test(claims.sub)) throw new Error('Invalid identity claims');
  return claims.sub;
}

module.exports = { settings, names, authorizationUrl, exchange, digest, same, tokenPattern };
