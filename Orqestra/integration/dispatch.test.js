const assert = require('node:assert/strict');
const { test } = require('node:test');
const { spawnSync } = require('node:child_process');
const { createServer } = require('node:net');
const { resolve } = require('node:path');
const { Queue } = require('bullmq');
const { withDatabase } = require('./environment');
const { runMigrations } = require('../src/config/migrations');

test('transactional execution dispatch on isolated PostgreSQL and Redis', { timeout: 20000 }, () =>
  withDatabase('dispatch', async (pool, url) => {
    process.env.DATABASE_URL = url;
    await runMigrations(pool, { apply: true });
    const { acceptManual, acceptOccurrence } = require('../src/modules/execution/executionDispatch');
    const { dispatchOne } = require('../src/queue/outboxDispatcher');
    const { pollScheduler } = require('../src/scheduler/schedulerService');
    const appPool = require('../src/config/db');
    const executionModel = require('../src/modules/execution/execution.model');
    const { createExecutionPublisher, executionQueueName } = require('../src/queue/executionQueue');
    const port = Number(process.env.ORQESTRA_TEST_REDIS_PORT);
    assert.ok(port > 1024 && ![6379, 6380].includes(port));
    const redisOptions = { host: '127.0.0.1', port, password: process.env.ORQESTRA_TEST_REDIS_PASSWORD };
    const prefix = 'dispatch-' + process.env.ORQESTRA_TEST_ID;
    const queue = new Queue(executionQueueName, { connection: redisOptions, prefix });
    const publisher = createExecutionPublisher(redisOptions, prefix);

    try {
      await pool.query(
        "INSERT INTO users (email, password_hash) VALUES ('dispatch@example.test', 'fixture');" +
        "INSERT INTO workflows (user_id,name,trigger_type,config,cron_expression,next_run_at) " +
        "VALUES (1,'cron fixture','cron','{\"steps\":[{\"id\":\"old\",\"type\":\"log\"}]}','0 0 * * *',NOW()-INTERVAL '1 day')"
      );
      const due = (await pool.query('SELECT next_run_at::text AS occurrence FROM workflows')).rows[0].occurrence;
      await pool.query(
        "CREATE FUNCTION fail_insert() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'fixture failure'; END $$;" +
        "CREATE TRIGGER fail_outbox BEFORE INSERT ON execution_outbox FOR EACH ROW EXECUTE FUNCTION fail_insert()"
      );
      await assert.rejects(acceptManual(1, 1), { code: 'P0001' });
      await assert.rejects(acceptOccurrence(1, due), { code: 'P0001' });
      assert.equal((await pool.query('SELECT count(*) FROM executions')).rows[0].count, '0');
      assert.equal((await pool.query('SELECT next_run_at::text AS occurrence FROM workflows')).rows[0].occurrence, due);
      await pool.query('DROP TRIGGER fail_outbox ON execution_outbox');

      await Promise.all(Array.from({ length: 8 }, () => pollScheduler()));
      const cron = (await pool.query('SELECT id, scheduled_for::text AS occurrence FROM executions')).rows;
      assert.equal(cron.length, 1);
      assert.equal(cron[0].occurrence, due);
      assert.ok((await pool.query('SELECT next_run_at > NOW() AS advanced FROM workflows')).rows[0].advanced);
      assert.equal(await acceptOccurrence(1, due), null);
      assert.equal(await acceptManual(1, 99), null);
      const manual = await acceptManual(1, 1);
      const legacy = await executionModel.createExecution(1, 1);
      await pool.query("INSERT INTO execution_outbox (execution_id,kind) VALUES ($1,'execution.enqueue')", [legacy.id]);
      await pool.query("UPDATE workflows SET config = '{\"steps\":[]}'");

      const socket = createServer();
      await new Promise(resolve => socket.listen(0, '127.0.0.1', resolve));
      const offlinePort = socket.address().port;
      await new Promise(resolve => socket.close(resolve));
      const offline = createExecutionPublisher({ ...redisOptions, port: offlinePort }, prefix);
      try {
        await assert.rejects(dispatchOne(offline));
      } finally {
        await offline.close();
      }
      const pending = (await pool.query(
        "SELECT e.status, o.published_at, o.available_at > NOW() AS deferred FROM executions e " +
        "JOIN execution_outbox o ON e.id=o.execution_id WHERE e.id=$1", [cron[0].id]
      )).rows[0];
      assert.deepEqual(pending, { status: 'pending', published_at: null, deferred: true });
      await pool.query('UPDATE execution_outbox SET available_at=NOW()');

      const publishers = [publisher, createExecutionPublisher(redisOptions, prefix)];
      try {
        assert.deepEqual(await Promise.all(publishers.map(p => dispatchOne(p))), [true, true]);
        assert.equal(await dispatchOne(publisher), false);
      } finally {
        await publishers[1].close();
      }
      for (const id of [manual, cron[0].id]) {
        const job = await queue.getJob('execution-' + id);
        assert.equal(job.data.executionId, id);
        assert.equal(job.opts.attempts, 5);
        assert.deepEqual(job.opts.backoff, { type: 'exponential', delay: 1000 });
        assert.equal(job.opts.removeOnComplete, false);
        assert.equal(job.opts.removeOnFail, false);
      }
      assert.equal(await queue.getJob('execution-' + legacy.id), undefined);
      assert.equal(await executionModel.markExecutionRunning(manual, 1, 1, 'wrong-id'), undefined);
      const active = await executionModel.markExecutionRunning(manual, 1, 1, 'execution-' + manual);
      assert.equal(active.workflow_snapshot.steps[0].id, 'old');
      assert.equal(await executionModel.markExecutionRunning(manual, 1, 1, 'execution-' + manual), undefined);

      const crashed = await acceptManual(1, 1);
      const child = spawnSync(process.execPath, ['-e',
        "const root=process.env.DISPATCH_SOURCE;" +
        "const {dispatchOne}=require(root+'/outboxDispatcher');" +
        "const {createExecutionPublisher}=require(root+'/executionQueue');" +
        "const pub=createExecutionPublisher({host:'127.0.0.1',port:Number(process.env.ORQESTRA_TEST_REDIS_PORT)," +
        "password:process.env.ORQESTRA_TEST_REDIS_PASSWORD},process.env.DISPATCH_PREFIX);" +
        "dispatchOne({async publish(intent){await pub.publish(intent); process.exit(0);}})" +
        ".then(()=>process.exit(2),()=>process.exit(3));"
      ], {
        env: { ...process.env, DISPATCH_SOURCE: resolve(__dirname, '../src/queue'), DISPATCH_PREFIX: prefix },
        timeout: 10000
      });
      assert.equal(child.status, 0);
      const before = await queue.getJob('execution-' + crashed);
      assert.ok(before);
      assert.equal(await dispatchOne(publisher), false);
      await executionModel.markExecutionRunning(crashed, 1, 1, before.id);
      await executionModel.markExecutionComplete(crashed);
      await pool.query("UPDATE execution_outbox SET lease_expires_at=NOW()-INTERVAL '1 second' WHERE execution_id=$1", [crashed]);
      assert.equal(await dispatchOne(publisher), true);
      assert.equal(await dispatchOne(publisher), false);
      assert.equal(await queue.getWaitingCount(), 3);
      assert.equal((await queue.getJob(before.id)).timestamp, before.timestamp);
      const recovered = (await pool.query(
        'SELECT e.status, o.attempt_count, o.published_at IS NOT NULL AS published FROM executions e ' +
        'JOIN execution_outbox o ON e.id=o.execution_id WHERE e.id=$1', [crashed]
      )).rows[0];
      assert.deepEqual(recovered, { status: 'success', attempt_count: 2, published: true });

      const reLeased = await acceptManual(1, 1);
      let resume;
      const paused = new Promise(resolve => { resume = resolve; });
      let claimed;
      const started = new Promise(resolve => { claimed = resolve; });
      const first = dispatchOne({
        async publish(intent) {
          claimed();
          await paused;
          await publisher.publish(intent);
        }
      });
      const replacement = createExecutionPublisher(redisOptions, prefix);
      try {
        await Promise.race([started, first.then(() => { throw new Error('Expected a dispatch claim'); })]);
        await pool.query("UPDATE execution_outbox SET lease_expires_at=NOW()-INTERVAL '1 second' WHERE execution_id=$1", [reLeased]);
        assert.equal(await dispatchOne(replacement), true);
        assert.ok(await executionModel.markExecutionRunning(reLeased, 1, 1, 'execution-' + reLeased));
      } finally {
        resume();
        await Promise.all([first, replacement.close()]);
      }
      assert.equal(await queue.getWaitingCount(), 4);
      assert.equal((await executionModel.getExecutionById(reLeased, 1)).status, 'running');
    } finally {
      await publisher.close();
      await queue.close();
      await appPool.end();
    }
  })
);
