const assert = require('node:assert/strict');
const { test } = require('node:test');
const { spawnSync } = require('node:child_process');
const { createServer } = require('node:net');
const { resolve } = require('node:path');
const { Queue, QueueEvents, Worker, UnrecoverableError } = require('bullmq');
const { withDatabase } = require('./environment');
const { runMigrations } = require('../src/config/migrations');

test('durable failure notices and bounded reconciliation on disposable services', { timeout: 40000 }, () =>
  withDatabase('deadletter', async (pool, url) => {
    process.env.DATABASE_URL = url;
    process.env.HTTP_ALLOWED_ORIGINS = 'https://notice-fixture.example';
    await runMigrations(pool, { apply: true });
    await pool.query("INSERT INTO users (email,password_hash) VALUES ('notices@example.test','')");
    const appPool = require('../src/config/db');
    const { acceptManual } = require('../src/modules/execution/executionDispatch');
    const checkpoint = require('../src/modules/execution/checkpoint.model');
    const { ExecutionError } = require('../src/reliability/failurePolicy');
    const { processManagedDelivery } = require('../src/workers/managedDelivery');
    const registry = require('../src/engine/actionRegistry');
    const { createQueueSession } = require('../src/queue/queueSession');
    const { createExecutionPublisher, executionQueueName } = require('../src/queue/executionQueue');
    const { createDeadLetterPublisher, deadLetterQueueName, noticeJobId } = require('../src/deadletter/deadLetterQueue');
    const { consumeNotice } = require('../src/deadletter/dlqWorker');
    const { dispatchOne } = require('../src/queue/outboxDispatcher');
    const { reconcileExecutions, reconcileNotices } = require('../src/deadletter/reconciler');
    const prefix = 'notices-' + process.env.ORQESTRA_TEST_ID;
    const connection = { host: '127.0.0.1', port: Number(process.env.ORQESTRA_TEST_REDIS_PORT),
      password: process.env.ORQESTRA_TEST_REDIS_PASSWORD };
    const session = createQueueSession(connection, prefix);
    const executor = createExecutionPublisher(connection, prefix);
    const forwarder = createDeadLetterPublisher(connection, prefix);
    const executionQueue = new Queue(executionQueueName, { connection, prefix });
    const notices = new Queue(deadLetterQueueName, { connection, prefix });
    const events = new QueueEvents(executionQueueName, { connection, prefix });
    for (const emitter of [executionQueue, notices, events]) emitter.on('error', () => {});

    async function fixture(steps = []) {
      const { rows: [workflow] } = await pool.query(
        "INSERT INTO workflows (user_id,name,trigger_type,config) VALUES (1,'fixture','manual',$1) RETURNING id", [{ steps }]
      );
      const id = await acceptManual(workflow.id, 1);
      return { id: 'execution-' + id, name: 'execute-workflow', data: { executionId: id, workflowId: workflow.id, userId: 1 } };
    }
    const idOf = run => run.data.executionId;
    const readFailure = async run => (await pool.query('SELECT * FROM execution_failures WHERE execution_id=$1', [idOf(run)])).rows[0];
    const readExecution = async run => (await pool.query('SELECT * FROM executions WHERE id=$1', [idOf(run)])).rows[0];
    const readNotice = async run => (await pool.query(
      "SELECT * FROM execution_outbox WHERE kind='dlq.publish' AND execution_id=$1", [idOf(run)])).rows[0];
    const expireClaim = run => pool.query("UPDATE executions SET claim_expires_at=NOW()-INTERVAL '1 second' WHERE id=$1", [idOf(run)]);
    async function finishQueueOnly(run, reason) {
      const queued = await executionQueue.getJob(run.id);
      assert.ok(queued);
      const worker = new Worker(executionQueueName, async job => {
        if (job.id !== run.id) throw new UnrecoverableError('other fixture');
        throw new UnrecoverableError(reason);
      }, { connection, prefix });
      worker.on('error', () => {});
      try {
        await assert.rejects(queued.waitUntilFinished(events, 5000));
      } finally {
        await worker.close();
      }
    }

    const reserve = createServer();
    await new Promise(resolve => reserve.listen(0, '127.0.0.1', resolve));
    const offline = { ...connection, port: reserve.address().port };
    await new Promise(resolve => reserve.close(resolve));

    try {
      await events.waitUntilReady();
      const exhausted = await fixture();
      const claim = await checkpoint.claimExecution(exhausted.data, exhausted.id);
      await pool.query("CREATE FUNCTION reject_failure_record() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN " +
        "RAISE EXCEPTION 'fixture'; END $$; CREATE TRIGGER reject_failure_record BEFORE INSERT ON execution_failures " +
        "FOR EACH ROW EXECUTE FUNCTION reject_failure_record()");
      await assert.rejects(checkpoint.recordAttemptFailure(claim, new ExecutionError('transient_infrastructure', 'retry'), true));
      assert.equal((await readExecution(exhausted)).status, 'running');
      assert.equal(await readNotice(exhausted), undefined);
      await pool.query('DROP TRIGGER reject_failure_record ON execution_failures');
      await checkpoint.recordAttemptFailure(claim, new ExecutionError('transient_infrastructure', 'retry'), true);
      assert.equal((await readFailure(exhausted)).failure_code, 'infrastructure_retry_exhausted');
      assert.equal((await readFailure(exhausted)).attempts_started, 1);
      assert.equal((await readNotice(exhausted)).published_at, null);
      await reconcileExecutions(session);

      const offlineForwarder = createDeadLetterPublisher(offline, prefix);
      try {
        await assert.rejects(dispatchOne(offlineForwarder, 'dlq.publish'));
      } finally {
        await offlineForwarder.close();
      }
      assert.equal((await readNotice(exhausted)).published_at, null);
      await pool.query("UPDATE execution_outbox SET available_at=NOW() WHERE execution_id=$1 AND kind='dlq.publish'", [idOf(exhausted)]);

      const crash = spawnSync(process.execPath, ['-e', [
        "const p=process.env.FIXTURE_SOURCE;",
        "const pub=require(p+'/deadletter/deadLetterQueue').createDeadLetterPublisher(JSON.parse(process.env.FIXTURE_REDIS),process.env.FIXTURE_PREFIX);",
        "require(p+'/queue/outboxDispatcher').dispatchOne({async publish(intent){",
        "await pub.publish(intent);process.exit(23);}},'dlq.publish').then(()=>process.exit(7),()=>process.exit(8));"
      ].join('\n')], {
        env: { ...process.env, FIXTURE_SOURCE: resolve(__dirname, '../src'), FIXTURE_PREFIX: prefix,
          FIXTURE_REDIS: JSON.stringify(connection) }, timeout: 10000
      });
      assert.equal(crash.status, 23);
      const noticeId = noticeJobId(idOf(exhausted));
      const original = await notices.getJob(noticeId);
      assert.ok(original);
      assert.deepEqual(original.data, { executionId: idOf(exhausted) });
      assert.equal(await dispatchOne(forwarder, 'dlq.publish'), false);
      await pool.query("UPDATE execution_outbox SET lease_expires_at=NOW()-INTERVAL '1 second' WHERE execution_id=$1 AND kind='dlq.publish'", [idOf(exhausted)]);
      assert.equal(await dispatchOne(forwarder, 'dlq.publish'), true);
      assert.equal((await notices.getJob(noticeId)).timestamp, original.timestamp);
      assert.equal(await notices.getWaitingCount(), 1);
      assert.equal((await readExecution(exhausted)).moved_to_dlq, true);
      await consumeNotice(original);
      const first = (await readFailure(exhausted)).received_at;
      assert.ok(first);
      await consumeNotice(original);
      assert.deepEqual((await readFailure(exhausted)).received_at, first);

      const ordinary = await fixture([{ id: 'unsupported', type: 'unknown' }]);
      await assert.rejects(processManagedDelivery(ordinary), /step_failed/);
      assert.equal(await readFailure(ordinary), undefined);
      assert.equal(await readNotice(ordinary), undefined);
      // Mark the ordinary fixture's initial dispatch complete without running it.
      await pool.query("UPDATE execution_outbox SET published_at=NOW() WHERE execution_id=$1", [idOf(ordinary)]);

      const unresolved = await fixture([{ id: 'started', type: 'http', url: 'https://notice-fixture.example/api' }]);
      assert.equal(await dispatchOne(executor), true);
      const active = await checkpoint.claimExecution(unresolved.data, unresolved.id);
      await checkpoint.loadCheckpoints(active, active.workflow_snapshot.steps);
      await checkpoint.startAction(active, 'started');
      await finishQueueOnly(unresolved, 'job stalled more than allowable limit');
      await reconcileExecutions(session);
      assert.equal((await readExecution(unresolved)).status, 'running');
      assert.equal(await readFailure(unresolved), undefined);
      await expireClaim(unresolved);
      const disconnected = createQueueSession(offline, prefix);
      try {
        assert.equal((await reconcileExecutions(disconnected)).redisUnavailable, true);
        assert.equal((await readExecution(unresolved)).status, 'running');
      } finally {
        await disconnected.close();
      }
      // A new reader observes the retained failure without QueueEvents or the failed worker.
      const restarted = createQueueSession(connection, prefix);
      try {
        await Promise.all([reconcileExecutions(session), reconcileExecutions(restarted)]);
      } finally {
        await restarted.close();
      }
      assert.equal((await readExecution(unresolved)).failure_code, 'terminal_stall');
      assert.equal((await readExecution(unresolved)).attempts_started, 1);
      assert.equal((await readFailure(unresolved)).queue_state, 'failed');
      assert.equal((await readFailure(unresolved)).queue_attempts_started, 1);
      assert.equal((await readFailure(unresolved)).queue_job_id, unresolved.id);
      assert.equal((await readFailure(unresolved)).unresolved_external_action, true);
      assert.ok((await readFailure(unresolved)).queue_finished_at);
      assert.equal((await pool.query("SELECT count(*) FROM execution_outbox WHERE execution_id=$1 AND kind='dlq.publish'",
        [idOf(unresolved)])).rows[0].count, '1');
      await assert.rejects(checkpoint.finishExecution(active, 1), checkpoint.LostClaimError);

      const success = await fixture();
      assert.equal(await dispatchOne(executor), true);
      await processManagedDelivery(success);
      await finishQueueOnly(success, 'raw fixture failure');
      await reconcileExecutions(session);
      assert.equal((await readExecution(success)).status, 'success');
      assert.equal((await readFailure(success)).failure_code, 'queue_outcome_conflict');

      const uncertain = await fixture([{ id: 'external', type: 'http', url: 'https://notice-fixture.example/api', method: 'POST' }]);
      let externalCalls = 0;
      registry.http = async () => { externalCalls++; throw new Error('fixture ambiguous response'); };
      await assert.rejects(processManagedDelivery(uncertain), /external_outcome_uncertain/);
      await reconcileExecutions(session);
      await assert.rejects(processManagedDelivery(uncertain), /external_outcome_uncertain/);
      assert.equal(externalCalls, 1);
      assert.equal((await readFailure(uncertain)).failure_category, 'external');
      assert.equal((await readFailure(uncertain)).unresolved_external_action, true);

      const missing = await fixture();
      await pool.query("UPDATE execution_outbox SET published_at=NOW()-INTERVAL '1 minute' WHERE execution_id=$1", [idOf(missing)]);
      const unpublished = await fixture();
      const interrupted = await fixture();
      await checkpoint.claimExecution(interrupted.data, interrupted.id);
      await expireClaim(interrupted);
      await pool.query("UPDATE execution_outbox SET created_at=NOW()-INTERVAL '1 minute' WHERE execution_id=$1", [idOf(interrupted)]);
      const legacy = (await pool.query(
        "INSERT INTO executions (workflow_id,user_id,status) VALUES ($1,1,'queued') RETURNING id", [unpublished.data.workflowId])).rows[0];
      await reconcileExecutions(session);
      assert.equal((await readFailure(missing)).failure_code, 'queue_evidence_missing');
      assert.equal((await readFailure(missing)).requires_review, true);
      assert.equal((await readFailure(interrupted)).failure_code, 'queue_evidence_missing');
      assert.equal((await readExecution(interrupted)).attempts_started, 1);
      assert.equal(await executionQueue.getJob(interrupted.id), undefined);
      assert.equal((await readExecution(unpublished)).status, 'pending');
      assert.equal((await pool.query('SELECT status FROM executions WHERE id=$1', [legacy.id])).rows[0].status, 'queued');
      assert.equal((await pool.query('SELECT count(*) FROM execution_failures WHERE execution_id=$1', [legacy.id])).rows[0].count, '0');

      // Simulate a notice whose publish was acknowledged before Redis evidence was lost.
      await pool.query("UPDATE execution_outbox SET published_at=NOW()-INTERVAL '1 minute' WHERE kind='dlq.publish' AND execution_id=$1", [idOf(missing)]);
      await reconcileNotices(session);
      assert.equal((await readNotice(missing)).published_at, null);
      assert.ok((await readFailure(missing)).requires_review);
      assert.ok((await readNotice(exhausted)).published_at);
    } finally {
      await Promise.all([executor.close(), forwarder.close(), session.close(), executionQueue.close(),
        notices.close(), events.close(), appPool.end()]);
    }
  })
);
