const assert = require('node:assert/strict');
const { createServer, request: httpRequest } = require('node:http');
const { test } = require('node:test');
const jwt = require('jsonwebtoken');
const Redis = require('ioredis');
const { withDatabase } = require('./environment');
const { runMigrations } = require('../src/config/migrations');
const { allocatePorts, proxyFor, services, waitFor } = require('./process-fixtures');

async function loseResponse(port, send) {
  let accepted = false;
  const proxy = createServer((request, response) => {
    const upstream = httpRequest({ host: '127.0.0.1', port, path: request.url,
      method: request.method, headers: request.headers }, reply => {
      accepted = reply.statusCode === 202;
      reply.resume();
      response.destroy();
    });
    upstream.on('error', () => response.destroy());
    request.pipe(upstream);
  });
  await new Promise((resolve, reject) => {
    proxy.once('error', reject);
    proxy.listen(0, '127.0.0.1', resolve);
  });
  try {
    await assert.rejects(send(proxy.address().port), TypeError);
    assert.ok(accepted, 'The API committed before the response was lost');
  } finally {
    await new Promise(resolve => proxy.close(resolve));
  }
}

test('manual idempotency survives API concurrency, rollback, lost responses, restart and Redis outage', { timeout: 55000 }, () =>
  withDatabase('idempotency', async (pool, url) => {
    await runMigrations(pool, { apply: true });
    await pool.query(`INSERT INTO users (id, email, password_hash) VALUES
      (1, 'first@example.test', ''), (2, 'second@example.test', '')`);
    const config = { steps: [{ id: 'log', type: 'log', message: 'fixture' }] };
    await pool.query(`INSERT INTO workflows (id, user_id, name, trigger_type, config) VALUES
      (1, 1, 'one', 'manual', $1), (2, 1, 'two', 'manual', $1),
      (3, 2, 'three', 'manual', $1), (4, 1, 'deletable', 'manual', $1)`, [config]);
    const [first, second] = await allocatePorts(2);
    const redisPort = Number(process.env.ORQESTRA_TEST_REDIS_PORT);
    assert.ok(redisPort > 1024 && ![6379, 6380].includes(redisPort));
    const proxy = await proxyFor(redisPort);
    const prefix = 'apiidem-' + process.env.ORQESTRA_TEST_ID;
    const password = process.env.ORQESTRA_TEST_REDIS_PASSWORD;
    const redis = new Redis({ host: '127.0.0.1', port: redisPort, password, commandTimeout: 3000 });
    redis.on('error', () => {});
    const group = services({ ...process.env, DATABASE_URL: url, MIGRATION_DATABASE_URL: '',
      REDIS_HOST: '127.0.0.1', REDIS_PORT: String(proxy.port), REDIS_PREFIX: prefix, REDIS_PASSWORD: password });
    const authorization = id => 'Bearer ' + jwt.sign({ id }, process.env.JWT_SECRET);
    function trigger(port, workflow, key, user = 1, body) {
      const headers = { authorization: authorization(user) };
      if (key !== undefined) headers['idempotency-key'] = key;
      if (body !== undefined) headers['content-type'] = 'application/json';
      return fetch(`http://127.0.0.1:${port}/executions/${workflow}/trigger`, {
        method: 'POST', headers, body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(10000)
      });
    }
    async function startApi(port) {
      const process = group.start('server.js', { PORT: String(port), REDIS_PORT: String(redisPort) });
      await waitFor(async () => {
        try {
          const response = await fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(1500) });
          return response.ok && (await response.json()).rate_limit_redis === 'available';
        }
        catch { return false; }
      }, 'API health');
      return process;
    }
    async function counts() {
      return (await pool.query(`SELECT (SELECT count(*)::int FROM executions) AS executions,
        (SELECT count(*)::int FROM execution_outbox) AS intents,
        (SELECT count(*)::int FROM api_idempotency) AS receipts`)).rows[0];
    }

    try {
      proxy.offline();
      const api = await startApi(first);
      await startApi(second);
      group.start('queue/outboxDispatcher.js');
      const key = 'concurrent-fixture';
      const responses = await Promise.all(Array.from({ length: 12 }, (_, index) =>
        trigger(index % 2 ? first : second, '01', key, 1, index % 2 ? {} : undefined)));
      const original = await responses[0].json();
      for (const response of responses.slice(1)) {
        assert.equal(response.status, 202);
        assert.deepEqual(await response.json(), original);
      }
      assert.equal(responses[0].status, 202);
      const id = original.execution_id;
      assert.deepEqual(await counts(), { executions: 1, intents: 1, receipts: 1 });
      const [saved] = (await pool.query(`SELECT e.status, e.workflow_snapshot, e.queue_job_id, o.published_at,
        r.created_at, octet_length(r.key_digest) AS key_bytes FROM executions e
        JOIN execution_outbox o ON e.id=o.execution_id JOIN api_idempotency r ON e.id=r.execution_id`)).rows;
      assert.equal(saved.status, 'pending');
      assert.deepEqual(saved.workflow_snapshot, config);
      assert.equal(saved.queue_job_id, 'execution-' + id);
      assert.equal(saved.published_at, null);
      assert.equal(saved.key_bytes, 32);
      assert.ok(saved.created_at instanceof Date);
      const conflict = await trigger(second, 2, key);
      assert.equal(conflict.status, 409);
      assert.doesNotMatch(await conflict.text(), /concurrent-fixture|execution_id/);
      assert.equal((await trigger(first, 1, key, 1, { input: true })).status, 400);
      assert.equal((await trigger(first, 1, ['one', 'two'])).status, 400);
      assert.equal((await trigger(first, 1, key, 2)).status, 404);
      assert.equal((await fetch(`http://127.0.0.1:${first}/executions/${id}`, { headers: { authorization: authorization(2) } })).status, 404);
      const independent = await trigger(first, 3, key, 2);
      assert.equal(independent.status, 202);
      assert.notEqual((await independent.json()).execution_id, id);
      const competing = await Promise.all([trigger(first, 1, 'conflict-race'), trigger(second, 2, 'conflict-race')]);
      assert.deepEqual(competing.map(response => response.status).sort(), [202, 409]);

      const beforeRollback = await counts();
      await pool.query(`CREATE FUNCTION reject_fixture_receipt() RETURNS trigger LANGUAGE plpgsql
        AS $$ BEGIN RAISE EXCEPTION 'disposable receipt fault'; END $$;
        CREATE TRIGGER reject_fixture_receipt BEFORE INSERT ON api_idempotency
        FOR EACH ROW EXECUTE FUNCTION reject_fixture_receipt()`);
      const failure = await trigger(first, 1, 'rollback-fixture');
      assert.equal(failure.status, 500);
      assert.deepEqual(await failure.json(), { error: 'Internal server error' });
      assert.deepEqual(await counts(), beforeRollback);
      await pool.query('DROP TRIGGER reject_fixture_receipt ON api_idempotency');
      assert.equal((await trigger(first, 1, 'rollback-fixture')).status, 202);

      await loseResponse(first, port => trigger(port, 1, 'lost-response'));
      const lostId = (await pool.query(`SELECT execution_id FROM api_idempotency
        WHERE key_digest=sha256(convert_to($1,'UTF8')) AND user_id=1`, ['lost-response'])).rows[0].execution_id;
      await group.stop(api);
      await startApi(first);
      assert.equal((await (await trigger(first, 1, 'lost-response')).json()).execution_id, lostId);
      assert.deepEqual(await counts(), { executions: 5, intents: 5, receipts: 5 });

      const unkeyed = await Promise.all([trigger(first, 1, undefined, 1, { legacy: true }), trigger(second, 1)]);
      assert.ok(unkeyed.every(response => response.status === 202));
      assert.equal(new Set((await Promise.all(unkeyed.map(response => response.json()))).map(x => x.execution_id)).size, 2);
      const accepted = await trigger(first, 4, 'deleted-workflow');
      assert.equal(accepted.status, 202);
      const deleted = await accepted.json();
      proxy.online();
      await waitFor(async () => (await pool.query('SELECT count(*)::int AS n FROM execution_outbox WHERE published_at IS NOT NULL')).rows[0].n === 8,
        'all dispatch intents publish after Redis returns');
      assert.equal(await redis.llen(prefix + ':workflow-execution:wait'), 8);
      assert.equal(JSON.parse(await redis.hget(prefix + ':workflow-execution:execution-' + id, 'data')).executionId, id);
      await pool.query("UPDATE executions SET status='success' WHERE id=$1", [deleted.execution_id]);
      const removal = await fetch(`http://127.0.0.1:${first}/workflows/4`, { method: 'DELETE', headers: { authorization: authorization(1) } });
      assert.ok(removal.ok);
      assert.deepEqual(await (await trigger(second, 4, 'deleted-workflow')).json(), deleted);
      assert.equal((await trigger(second, 2, 'deleted-workflow')).status, 409);
      assert.deepEqual(await counts(), { executions: 7, intents: 8, receipts: 6 });
    } finally {
      try { await group.close(); } finally {
        redis.disconnect();
        await proxy.close();
      }
    }
  }));
