const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const http = require('node:http');
const { test } = require('node:test');
const jwt = require('jsonwebtoken');
const Redis = require('ioredis');
const { withDatabase } = require('./environment');
const { runMigrations } = require('../src/config/migrations');
const { hashPassword } = require('../src/utils/hash');
const { allocatePorts, proxyFor, services, waitFor } = require('./process-fixtures');

test('distributed API limits enforce independent scopes, expiry, outages and idempotent admission', { timeout: 65000 }, () =>
  withDatabase('ratelimit', async (pool, url) => {
    await runMigrations(pool, { apply: true });
    const storedHash = await hashPassword(randomBytes(24).toString('hex'));
    const wrongPassword = randomBytes(24).toString('hex');
    const signupPassword = randomBytes(24).toString('hex');
    await pool.query(`INSERT INTO users (email,password_hash) VALUES
      ('owner@example.test',$1),('other@example.test',$1)`, [storedHash]);
    const workflow = { name: 'test', trigger_type: 'manual', config: { steps: [{ id: 'log', type: 'log', message: 'fixture' }] } };
    await pool.query(`INSERT INTO workflows (user_id,name,trigger_type,config) VALUES
      (1,'one','manual',$1),(1,'two','manual',$1),(2,'three','manual',$1)`, [workflow.config]);
    const [first, second, generic] = await allocatePorts(3);
    const redisPort = Number(process.env.ORQESTRA_TEST_REDIS_PORT);
    assert.ok(redisPort > 1024 && ![6379, 6380].includes(redisPort));
    const proxy = await proxyFor(redisPort);
    const prefix = 'rate-' + process.env.ORQESTRA_TEST_ID;
    const namespace = 'orqestra:api-rate:v1:' + prefix + ':';
    const password = process.env.ORQESTRA_TEST_REDIS_PASSWORD;
    const redis = new Redis({ host: '127.0.0.1', port: redisPort, password, commandTimeout: 3000 });
    redis.on('error', () => {});
    const group = services({ ...process.env, DATABASE_URL: url, REDIS_HOST: '127.0.0.1',
      REDIS_PORT: String(proxy.port), REDIS_PREFIX: prefix, REDIS_PASSWORD: password,
      API_RATE_LOGIN_IP_MAX: '2', API_RATE_LOGIN_ACCOUNT_MAX: '2', API_RATE_SIGNUP_IP_MAX: '1',
      API_RATE_WORKFLOW_READ_MAX: '2', API_RATE_WORKFLOW_WRITE_MAX: '1', API_RATE_EXECUTION_READ_MAX: '2',
      API_RATE_EXECUTION_READ_WINDOW_MS: '2000', API_RATE_TRIGGER_REQUEST_MAX: '8', API_RATE_TRIGGER_ADMISSION_MAX: '2' });
    const token = id => jwt.sign({ id }, process.env.JWT_SECRET);
    function request(port, route, { method = 'GET', user, body, key, source = '127.0.0.1', forwarded } = {}) {
      const headers = {};
      if (user) headers.authorization = 'Bearer ' + token(user);
      if (body) headers['content-type'] = 'application/json';
      if (key) headers['idempotency-key'] = key;
      if (forwarded) headers['x-forwarded-for'] = forwarded;
      return new Promise((resolve, reject) => {
        const client = http.request({ host: '127.0.0.1', port, path: route, method, headers, localAddress: source,
          signal: AbortSignal.timeout(10000) }, response => {
          const chunks = [];
          response.on('data', chunk => chunks.push(chunk));
          response.on('error', reject);
          response.on('end', () => {
            try {
              resolve({ status: response.statusCode, headers: new Headers(response.headers),
                body: JSON.parse(Buffer.concat(chunks)) });
            } catch (error) { reject(error); }
          });
        });
        client.on('error', reject);
        client.end(body && JSON.stringify(body));
      });
    }
    async function startApi(port, overrides = {}) {
      group.start('server.js', { PORT: String(port), ...overrides });
      await waitFor(async () => {
        try { return (await request(port, '/health')).body.rate_limit_redis === 'available'; }
        catch { return false; }
      }, 'API Redis available');
    }
    const login = (port, email, options = {}) => request(port, '/auth/login', { method: 'POST',
      body: { email, password: wrongPassword }, ...options });
    const trigger = (port, id, key, user = 1) => request(port, `/executions/${id}/trigger`, { method: 'POST', user, key });
    const workflowRead = (port, user) => request(port, '/workflows', { user });
    const executionRead = (port, user) => request(port, '/executions/99999', { user });
    const receiptCount = async () => (await pool.query('SELECT count(*)::int AS n FROM api_idempotency')).rows[0].n;

    try {
      await Promise.all([startApi(first), startApi(second)]);

      const known = await login(first, 'owner@example.test');
      const unknown = await login(second, 'Owner@EXAMPLE.TEST', { source: '127.0.0.2' });
      assert.equal(known.status, 401);
      assert.equal(unknown.status, 401);
      assert.deepEqual(known.body, unknown.body);
      const accountBlocked = await login(first, 'OWNER@example.test', { source: '127.0.0.2' });
      assert.equal(accountBlocked.status, 429, 'The account limit is shared across IPs and instances');
      assert.equal((await login(second, 'unregistered@example.test')).status, 401);
      const ipBlocked = await login(first, 'another@example.test', { forwarded: '203.0.113.15' });
      assert.equal(ipBlocked.status, 429, 'A spoofed forwarded address cannot avoid the socket IP limit');
      assert.deepEqual(ipBlocked.body, accountBlocked.body);
      assert.ok(Number(ipBlocked.headers.get('retry-after')) > 0);

      const signup = email => request(first, '/auth/signup', { method: 'POST', body: { email, password: signupPassword } });
      assert.equal((await signup('registered@example.test')).status, 200);
      assert.equal((await signup('blocked@example.test')).status, 429);
      assert.equal((await workflowRead(first, 1)).status, 200);
      assert.equal((await workflowRead(second, 1)).status, 200);
      assert.equal((await workflowRead(first, 1)).status, 429);
      assert.equal((await workflowRead(second, 2)).status, 200);
      assert.equal((await request(first, '/workflows', { method: 'POST', user: 1, body: workflow })).status, 200);
      assert.equal((await request(second, '/workflows/2', { method: 'DELETE', user: 1 })).status, 429);
      assert.equal((await request(second, '/workflows', { method: 'POST', user: 2, body: workflow })).status, 200);

      assert.equal((await executionRead(first, 1)).status, 404);
      assert.equal((await executionRead(second, 1)).status, 404);
      const exhausted = await executionRead(first, 1);
      assert.equal(exhausted.status, 429);
      assert.equal(exhausted.headers.get('ratelimit-limit'), '2');
      assert.equal(exhausted.headers.get('ratelimit-remaining'), '0');
      const [readKey] = await redis.keys(namespace + '*EXECUTION_READ:1');
      const ttl = await redis.pttl(readKey);
      const wait = Number(exhausted.headers.get('retry-after'));
      assert.ok(ttl > 0 && ttl <= 2000);
      assert.ok(wait >= Math.ceil(ttl / 1000) && wait <= Math.ceil(ttl / 1000) + 1);
      assert.equal(exhausted.headers.get('ratelimit-reset'), String(wait));
      assert.equal((await executionRead(second, 2)).status, 404);
      await waitFor(async () => !await redis.exists(readKey), 'Redis window expires', 4000);
      assert.equal((await executionRead(second, 1)).status, 404);

      const [a, b] = await Promise.all([trigger(first, 1, 'same-key'), trigger(second, 1, 'same-key')]);
      assert.equal(a.status, 202);
      assert.deepEqual(a.body, b.body);
      const [quota] = await redis.keys(namespace + '*TRIGGER_ADMISSION:1');
      assert.equal(await redis.get(quota), '1');
      assert.equal((await trigger(first, 1, 'second-key')).status, 202);
      assert.equal((await trigger(second, 1, 'denied-key')).status, 429);
      assert.equal(await receiptCount(), 2, 'Admission denial rolls back the receipt');
      const quotaBeforeReplay = await redis.get(quota);
      assert.deepEqual((await trigger(second, 1, 'same-key')).body, a.body);
      assert.equal((await trigger(first, 2, 'same-key')).status, 409);
      assert.equal(await redis.get(quota), quotaBeforeReplay);
      assert.equal((await trigger(first, 3, 'same-key', 2)).status, 202);
      const counts = (await pool.query(`SELECT (SELECT count(*)::int FROM executions) AS executions,
         (SELECT count(*)::int FROM execution_outbox) AS intents`)).rows[0];
      assert.deepEqual(counts, { executions: 3, intents: 3 });

      const keys = await redis.keys(namespace + '*');
      assert.ok(keys.length > 0 && keys.every(key => !key.includes('@')));
      assert.ok((await Promise.all(keys.map(key => redis.pttl(key)))).every(ttl => ttl > 0 || ttl === -2));
      assert.deepEqual(await redis.keys(prefix + ':*'), [], 'Rate limiting does not write to the BullMQ namespace');

      proxy.offline();
      await waitFor(async () => (await request(first, '/health')).body.rate_limit_redis === 'unavailable', 'health reports Redis outage');
      assert.equal((await login(first, 'owner@example.test')).status, 503);
      assert.equal((await signup('outage@example.test')).status, 503);
      assert.equal((await trigger(first, 1, 'outage-key')).status, 503);
      assert.equal((await trigger(second, 1, 'same-key')).status, 503);
      assert.equal(await receiptCount(), 3);
      proxy.online();
      await Promise.all([first, second].map(port => waitFor(async () =>
        (await request(port, '/health')).body.rate_limit_redis === 'available', `Redis reconnects on API port ${port}`)));
      assert.deepEqual((await trigger(second, 1, 'same-key')).body, a.body);
      assert.equal((await trigger(first, 1, 'same-key')).status, 202);
      const requestBlocked = await trigger(second, 1, 'same-key');
      assert.equal(requestBlocked.status, 429);
      assert.equal(requestBlocked.headers.get('ratelimit-limit'), '8');
      assert.equal(await redis.get(quota), quotaBeforeReplay);
      assert.equal(await receiptCount(), 3);

      await startApi(generic, { REDIS_PREFIX: prefix + '-general', API_RATE_IP_MAX: '2', API_RATE_USER_MAX: '1' });
      assert.equal((await request(generic, '/protected', { user: 1 })).status, 200);
      const userBlocked = await request(generic, '/protected', { user: 1, source: '127.0.0.2' });
      assert.equal(userBlocked.status, 429);
      assert.equal(userBlocked.headers.get('ratelimit-limit'), '1');
      assert.equal((await request(generic, '/not-a-route')).status, 404);
      assert.equal((await request(generic, '/workflows', { user: 2, forwarded: '203.0.113.16' })).status, 429);
      assert.equal((await request(generic, '/health')).status, 200);
    } finally {
      try { await group.close(); } finally {
        redis.disconnect();
        await proxy.close();
      }
    }
  }));
