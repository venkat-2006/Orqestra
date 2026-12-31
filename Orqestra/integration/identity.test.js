const { test } = require('node:test');
const assert = require('node:assert/strict');
const { generateKeyPairSync, randomBytes } = require('node:crypto');
const jwt = require('jsonwebtoken');
const { withDatabase } = require('./environment');
const { runMigrations } = require('../src/config/migrations');
const { allocatePorts, waitFor } = require('./process-fixtures');

test('both OAuth providers enforce PKCE, browser binding, owner linking and session revocation', { timeout: 45000 }, () =>
  withDatabase('identity', async (pool, url) => {
    await runMigrations(pool, { apply: true });
    const [port] = await allocatePorts(1);
    const origin = 'http://127.0.0.1:' + port;
    const fixture = randomBytes(32).toString('hex');
    Object.assign(process.env, {
      DATABASE_URL: url, OAUTH_PUBLIC_ORIGIN: origin, API_SIGNUP_ENABLED: 'true', API_RATE_LOGIN_IP_MAX: '100',
      OAUTH_GITHUB_CLIENT_ID: 'github-fixture', OAUTH_GITHUB_CLIENT_SECRET: fixture,
      OAUTH_GOOGLE_CLIENT_ID: 'google-fixture', OAUTH_GOOGLE_CLIENT_SECRET: fixture,
      REDIS_PREFIX: 'identity-' + process.env.ORQESTRA_TEST_ID
    });
    const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const attempts = new Map();
    const { digest } = require('../src/modules/auth/oauthProvider');
    const { createApi } = require('../src/api');
    const upstream = async (endpoint, options) => {
      assert.equal(options.redirect, 'error');
      if (endpoint.endsWith('/token') || endpoint.endsWith('/access_token')) {
        const code = options.body.get('code');
        const attempt = attempts.get(code);
        if (!attempt) return new Response(null, { status: 401 });
        assert.equal(options.body.get('client_secret'), fixture);
        assert.equal(digest(options.body.get('code_verifier')).toString('base64url'), attempt.challenge);
        if (attempt.provider === 'github') return Response.json({ access_token: fixture + '.' + code });
        return Response.json({ id_token: jwt.sign({ sub: attempt.subject, nonce: attempt.badNonce ?? attempt.nonce },
          privateKey, { algorithm: 'RS256', keyid: 'fixture', issuer: 'https://accounts.google.com',
            audience: attempt.audience ?? 'google-fixture', expiresIn: '5m' }) });
      }
      if (endpoint === 'https://api.github.com/user') {
        const code = options.headers.Authorization.split('.').at(-1);
        return Response.json({ id: attempts.get(code).subject, email: 'owner@identity.example.test' });
      }
      assert.equal(endpoint, 'https://www.googleapis.com/oauth2/v3/certs');
      return Response.json({ keys: [{ ...publicKey.export({ format: 'jwk' }), kid: 'fixture', use: 'sig', alg: 'RS256' }] });
    };
    const app = createApi(undefined, { oauthFetch: upstream });
    async function request(path, status, opts = {}) {
      const response = await fetch(origin + path, { ...opts, redirect: 'manual',
        signal: AbortSignal.timeout(5000) });
      assert.equal(response.status, status, path.split('?')[0]);
      return response;
    }
    const asCookie = response => response.headers.getSetCookie().map(header => header.split(';')[0]);
    const session = response => asCookie(response).find(value => value.startsWith('orqestra_local_session='));
    function capture(provider, response, url, subject, extra = {}) {
      const params = new URL(url).searchParams;
      assert.equal(params.get('code_challenge_method'), 'S256');
      const code = randomBytes(12).toString('hex');
      attempts.set(code, { provider, subject, challenge: params.get('code_challenge'), nonce: params.get('nonce'), ...extra });
      return {
        cookie: asCookie(response)[0], path: '/auth/oauth/' + provider + '/callback?' +
          new URLSearchParams({ state: params.get('state'), code })
      };
    }
    const start = async (provider, subject, extra) => {
      const response = await request('/auth/oauth/' + provider + '/start', 302);
      return capture(provider, response, response.headers.get('location'), subject, extra);
    };
    const callback = (attempt, cookie = attempt.cookie) => request(attempt.path, 302, { headers: { cookie } });
    try {
      await app.listen({ host: '127.0.0.1', port });
      await waitFor(() => fetch(origin + '/ready').then(response => response.ok), 'disposable OAuth API');
      const password = randomBytes(24).toString('hex');
      const local = await (await request('/auth/signup', 200, { method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'owner@identity.example.test', password }) })).json();
      const github = await start('github', 42);
      assert.ok(!session(await callback(github, '')));
      const first = await callback(github);
      const githubSession = session(first);
      assert.ok(githubSession);
      assert.ok(!session(await callback(github)));
      const owner = (await (await request('/auth/session', 200, { headers: { cookie: githubSession } })).json()).user;
      assert.notEqual(owner.id, local.user.id);
      const googleBad = await start('google', 'mock-google', { badNonce: 'wrong' });
      assert.ok(!session(await callback(googleBad)));
      const googleAudience = await start('google', 'mock-google', { audience: 'different-client' });
      assert.ok(!session(await callback(googleAudience)));
      const google = await start('google', 'mock-google');
      const googleSession = session(await callback(google));
      assert.ok(googleSession);
      const googleOwner = (await (await request('/auth/session', 200, { headers: { cookie: googleSession } })).json()).user;
      assert.notEqual(googleOwner.id, owner.id);
      await request('/auth/session', 403, { method: 'DELETE', headers: { cookie: githubSession, origin: 'https://foreign.example.test' } });
      const linkOptions = { method: 'POST', headers: { origin, authorization: 'Bearer ' + local.token,
        'content-type': 'application/json' }, body: JSON.stringify({ password }) };
      await request('/auth/oauth/github/link', 403, { ...linkOptions, body: '{}' });
      const linking = async subject => {
        const response = await request('/auth/oauth/github/link', 200, linkOptions);
        return capture('github', response, (await response.json()).authorization_url, subject);
      };
      const conflicting = await linking(42);
      assert.equal((await callback(conflicting)).headers.get('location'), '/dashboard/?signin=unavailable');
      const newLink = await linking(43);
      assert.equal((await callback(newLink)).headers.get('location'), '/dashboard/#settings');
      const linked = await start('github', 43);
      const linkedCookie = session(await callback(linked));
      const linkedUser = (await (await request('/auth/session', 200, { headers: { cookie: linkedCookie } })).json()).user;
      assert.equal(linkedUser.id, local.user.id);
      const concurrent = await Promise.all([start('github', 44), start('github', 44)]);
      const authorized = await Promise.all(concurrent.map(async attempt => session(await callback(attempt))));
      assert.ok(authorized.every(Boolean));
      const owners = await Promise.all(authorized.map(async cookie =>
        (await (await request('/auth/session', 200, { headers: { cookie } })).json()).user.id));
      assert.equal(owners[0], owners[1]);
      const list = async cookie => (await (await request('/auth/sessions', 200, { headers: { cookie } })).json()).sessions;
      const visible = await list(authorized[0]);
      assert.equal(visible.length, 2);
      assert.equal(visible.filter(row => row.current).length, 1);
      assert.ok(visible.every(row => Object.keys(row).sort().join(',') === 'created_at,current,expires_at,id'));
      const other = visible.find(row => !row.current).id;
      const remove = (cookie, id, status) => request('/auth/sessions/' + id, status, { method: 'DELETE', headers: { cookie, origin } });
      await remove(googleSession, other, 404);
      await remove(authorized[0], other, 204);
      await request('/auth/session', 401, { headers: { cookie: authorized[1] } });
      const third = session(await callback(await start('github', 44)));
      await request('/auth/sessions/revoke-others', 200, { method: 'POST', headers: { origin, cookie: authorized[0] } });
      await request('/auth/session', 401, { headers: { cookie: third } });
      await request('/auth/identities/github', 404, { method: 'DELETE', headers: { origin, cookie: googleSession } });
      const unaffected = await request('/auth/identities', 200, { headers: { cookie: authorized[0] } });
      assert.deepEqual((await unaffected.json()).identities.map(row => row.provider), ['github']);
      await request('/auth/identities/github', 409, { method: 'DELETE', headers: { origin, cookie: authorized[0] } });
      await request('/auth/identities/github', 204, { ...linkOptions, method: 'DELETE' });
      await request('/auth/session', 401, { headers: { cookie: linkedCookie } });
      assert.deepEqual((await (await request('/auth/identities', 200, { headers: { authorization: linkOptions.headers.authorization } })).json()).identities, []);
      await request('/auth/session', 204, { method: 'DELETE', headers: { cookie: githubSession, origin } });
      await request('/auth/session', 401, { headers: { cookie: githubSession } });
      await pool.query('UPDATE browser_sessions SET expires_at=statement_timestamp()');
      await request('/auth/session', 401, { headers: { cookie: googleSession } });
    } finally {
      await app.close();
      await require('../src/config/db').end();
    }
  }));
