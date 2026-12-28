const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { test } = require('node:test');
const { testDatabase } = require('./environment');
const { runMigrations } = require('../src/config/migrations');
const database = testDatabase().pathname.slice(1);
const pool = require('../src/config/db');

const { createApi } = require('../src/api');
const { readApiRateLimits } = require('../src/config/apiRateLimits');
const { waitFor } = require('./process-fixtures');
const { signToken } = require('../src/utils/jwt');

test('Phase 7.3.1 isolated PostgreSQL and Fastify checks', async t => {
  const db = (await pool.query('SELECT current_database() AS name')).rows[0].name;
  assert.equal(db, database);
  t.after(() => pool.end());

  await runMigrations(pool, { apply: true });

  // This fixture exercises malformed requests repeatedly. The separate rate-limit
  // integration suite covers the signup and login quota responses.
  const app = createApi(readApiRateLimits({ API_RATE_LOGIN_IP_MAX: '25', API_RATE_LOGIN_ACCOUNT_MAX: '25',
    API_RATE_SIGNUP_IP_MAX: '25' }));
  t.after(() => app.close());
  await app.ready();
  await waitFor(async () => (await app.inject('/health')).json().rate_limit_redis === 'available', 'API rate-limit Redis');

  const credentials = { email: 'phase731@example.test', password: randomBytes(24).toString('hex') };
  const auth = (url, payload = credentials) => app.inject({ method: 'POST', url, payload });
  let owner;
  let headers;
  let other;
  let workflow;

  await t.test('signup and login return public fields and a valid token', async () => {
    const signups = await Promise.all([auth('/auth/signup'), auth('/auth/signup')]);
    assert.deepEqual(signups.map(r => r.statusCode).sort(), [200, 409]);
    const signup = signups.find(r => r.statusCode === 200).json();
    const login = await auth('/auth/login');
    assert.equal(login.statusCode, 200);
    for (const value of [signup, login.json()]) {
      assert.deepEqual(Object.keys(value.user).sort(), ['created_at', 'email', 'id']);
      assert.equal(value.user.email, credentials.email);
      assert.equal(typeof value.token, 'string');
    }
    owner = signup.user.id;
    headers = { authorization: 'Bearer ' + login.json().token };
    other = (await auth('/auth/signup', { ...credentials, email: 'other@example.test' })).json().user.id;
  });

  await t.test('auth rejects invalid input and sanitizes parser and storage errors', async () => {
    for (const payload of [{ email: 'invalid', password: 'ok' },
      { ...credentials, password: 1024 }, { ...credentials, password: String.fromCodePoint(233).repeat(37) }]) {
      assert.equal((await auth('/auth/signup', payload)).statusCode, 400);
    }
    assert.equal((await auth('/auth/login', { ...credentials, password: 'wrong' })).statusCode, 401);
    assert.equal((await auth('/auth/login', { ...credentials, email: 'missing@example.test' })).statusCode, 401);
    const malformed = await app.inject({ method:'POST', url:'/auth/login',
      headers:{ 'content-type':'application/json' }, payload:'{"password":invalid-fixture' });
    assert.equal(malformed.statusCode, 400);
    assert.deepEqual(malformed.json(), { error:'Invalid request' });
    const query = pool.query;
    try {
      pool.query = async () => { throw new Error('isolated-storage-detail'); };
      const failure = await auth('/auth/login');
      assert.equal(failure.statusCode, 500);
      assert.deepEqual(failure.json(), { error:'Internal server error' });
    } finally {
      pool.query = query;
    }
  });

  await t.test('workflow and execution routes scope access and validate IDs', async () => {
    const response = await app.inject({ method:'POST', url:'/workflows', headers,
      payload:{ name:'private fixture', trigger_type:'manual', config:{ steps:[{ id:'log',type:'log' }] } } });
    assert.equal(response.statusCode, 200);
    workflow = response.json().id;
    const otherHeaders = { authorization:'Bearer ' + signToken({ id:other }) };
    assert.equal((await app.inject({ url:'/workflows/'+workflow, headers })).statusCode, 200);
    assert.equal((await app.inject({ url:'/workflows/'+workflow, headers:otherHeaders })).statusCode, 404);
    assert.equal((await app.inject({ url:'/workflows/9999999999', headers })).statusCode, 400);
    assert.equal((await app.inject({ url:'/workflows/'+workflow,
      headers:{ authorization:headers.authorization.replace('Bearer','Basic') } })).statusCode, 401);
    assert.equal((await app.inject({ url:'/workflows/'+workflow,
      headers:{ authorization:'Bearer '+signToken({ id:-1 }) } })).statusCode, 401);

    const trigger = '/executions/'+workflow+'/trigger';
    assert.equal((await app.inject({ method:'POST', url:trigger, headers:otherHeaders })).statusCode, 404);
    const accepted = await app.inject({ method:'POST', url:trigger, headers });
    assert.equal(accepted.statusCode, 202);
    assert.equal(accepted.json().status, 'pending');
    const executed = (await pool.query("SELECT id,status FROM executions WHERE workflow_id=$1",[workflow])).rows[0];
    assert.equal(executed.status,'pending');
    assert.equal((await app.inject({ url:'/executions/'+executed.id, headers:otherHeaders })).statusCode, 404);
  });

  await t.test('worker rejects mismatched ownership before dispatching the DAG', async () => {
    const executionModel = require('../src/modules/execution/execution.model');
    const id = (await executionModel.createExecution(workflow, owner)).id;
    let processor;
    let workerOptions;
    let discards = 0;
    let calls = 0;
    class UnrecoverableError extends Error {}
    class Worker {
      constructor(_name, fn, options) {
        processor = fn;
        workerOptions = options;
      }
      on() {}
    }
    require.cache[require.resolve('bullmq')] = { exports: { ...require('bullmq'), Worker, UnrecoverableError } };
    require.cache[require.resolve('../src/queue/redis')] = { exports: {} };
    require.cache[require.resolve('../src/workers/workerHealth')] = { exports: {} };
    require.cache[require.resolve('../src/engine/dag/dagExecutor')] = {
      exports: { executeDAGWorkflow: async () => { calls++; return { success:true }; } }
    };
    require('../src/workers/executionWorker');
    assert.equal(workerOptions.maxStalledCount, 1);
    assert.equal(workerOptions.maxStartedAttempts, 5);
    await assert.rejects(processor({ data:{ executionId:id, workflowId:workflow, userId:owner },
      attemptsStarted:2, discard() { discards++; } }), /legacy_replay_disabled/);
    for (const data of [{ executionId:id, workflowId:workflow, userId:other },
      { executionId:id, workflowId:workflow+10, userId:owner }]) {
      await assert.rejects(processor({ data, discard() { discards++; } }), UnrecoverableError);
    }
    assert.equal(calls,0);
    assert.equal(discards,3);
    assert.equal((await executionModel.getExecutionById(id,owner)).status,'pending');
    await processor({ data:{ executionId:id, workflowId:workflow, userId:owner }, discard() {} });
    assert.equal(calls,1);
    assert.equal((await executionModel.getExecutionById(id,owner)).status,'success');
  });

  await t.test('workflow deletion waits for a concurrent execution insert and returns conflict', async () => {
    const client = await pool.connect();
    const url = '/workflows/'+workflow;
    let deletion;
    try {
      await client.query('BEGIN');
      await client.query("INSERT INTO executions (workflow_id,user_id,status) VALUES ($1,$2,'queued')",[workflow,owner]);
      deletion = Promise.resolve(app.inject({ method:'DELETE', url, headers }));
      let waiting = false;
      for (let i=0; i<50 && !waiting; i++) {
        const result = await pool.query("SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND query LIKE '%FOR UPDATE%'");
        waiting = result.rowCount > 0;
        if (!waiting) await new Promise(resolve=>setTimeout(resolve,20));
      }
      assert.equal(waiting,true);
      await client.query('COMMIT');
      assert.equal((await deletion).statusCode,409);
      assert.equal((await pool.query("SELECT 1 FROM executions WHERE workflow_id=$1 AND status='queued'",[workflow])).rowCount,1);
    } finally {
      await client.query('ROLLBACK');
      client.release();
      if (deletion) await deletion;
    }
    assert.equal((await app.inject({ method:'DELETE', url,
      headers:{ authorization:'Bearer '+signToken({ id:other }) } })).statusCode,404);
    await pool.query("UPDATE executions SET status='failed' WHERE workflow_id=$1 AND status IN ('queued','pending')",[workflow]);
    assert.equal((await app.inject({ method:'DELETE', url, headers })).statusCode,200);
  });
});
