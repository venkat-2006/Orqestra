const assert = require('node:assert/strict');
const { test } = require('node:test');
const { spawn } = require('node:child_process');
const { resolve } = require('node:path');
const { Queue, QueueEvents, Worker } = require('bullmq');
const { withDatabase } = require('./environment');
const { runMigrations } = require('../src/config/migrations');
const { MAX_JOB_ATTEMPTS, MAX_STALLED_RECOVERIES, JOB_BACKOFF } = require('../src/reliability/failurePolicy');

test('managed infrastructure retries and stalls on disposable BullMQ and PostgreSQL', { timeout: 50000 }, () =>
  withDatabase('retries', async (pool, url) => {
    process.env.DATABASE_URL = url;
    await runMigrations(pool, { apply: true });
    await pool.query("INSERT INTO users (email,password_hash) VALUES ('retries@example.test','')");

    const appPool = require('../src/config/db');
    const registry = require('../src/engine/actionRegistry');
    const { acceptManual } = require('../src/modules/execution/executionDispatch');
    const checkpoints = require('../src/modules/execution/checkpoint.model');
    const { processManagedDelivery } = require('../src/workers/managedDelivery');
    const { executionQueueName: name } = require('../src/queue/executionQueue');
    const { createQueueSession } = require('../src/queue/queueSession');
    const { reconcileExecutions } = require('../src/deadletter/reconciler');
    const prefix = 'retry-' + process.env.ORQESTRA_TEST_ID;
    const connection = { host: '127.0.0.1', port: Number(process.env.ORQESTRA_TEST_REDIS_PORT),
      password: process.env.ORQESTRA_TEST_REDIS_PASSWORD };
    const session = createQueueSession(connection, prefix);
    const options = { connection, prefix, maxStartedAttempts: MAX_JOB_ATTEMPTS,
      maxStalledCount: MAX_STALLED_RECOVERIES, lockDuration: 800, stalledInterval: 650 };
    const queue = new Queue(name, { connection, prefix, defaultJobOptions: { attempts: MAX_JOB_ATTEMPTS,
      backoff: JOB_BACKOFF, removeOnComplete: false, removeOnFail: false } });
    const events = new QueueEvents(name, { connection, prefix });
    queue.on('error', () => {});
    events.on('error', () => {});
    let worker;

    async function startWorker() {
      worker = new Worker(name, processManagedDelivery, options);
      worker.on('error', () => {});
      await worker.waitUntilReady();
    }
    async function stopWorker() {
      if (worker) await worker.close();
      worker = null;
    }
    async function fixture(steps) {
      const { rows: [workflow] } = await pool.query(
        "INSERT INTO workflows (user_id,name,trigger_type,config) VALUES (1,'fixture','manual',$1) RETURNING id", [{ steps }]);
      const executionId = await acceptManual(workflow.id, 1);
      return { id: 'execution-' + executionId, data: { executionId, workflowId: workflow.id, userId: 1 } };
    }
    const readState = async run => (await pool.query(
      'SELECT status, attempts_started, failure_code, started_at FROM executions WHERE id=$1',
      [run.data.executionId])).rows[0];
    const readStep = async (run, id) => (await pool.query(
      'SELECT status, output, retry_count, started_at FROM execution_steps WHERE execution_id=$1 AND step_id=$2',
      [run.data.executionId, id])).rows[0];
    const enqueue = (run, fast = false) => queue.add('execute-workflow', run.data, {
      jobId: run.id, ...(fast ? { backoff: { type: 'exponential', delay: 20 } } : {})
    });
    const expire = run => pool.query("UPDATE executions SET claim_expires_at=NOW()-INTERVAL '1 second' WHERE id=$1",
      [run.data.executionId]);

    async function crashWorker(run) {
      const script = [
        "const {Worker}=require(process.env.RETRY_BULLMQ);",
        "const root=process.env.RETRY_SRC;",
        "const actions=require(root+'/engine/actionRegistry');",
        "const {processManagedDelivery}=require(root+'/workers/managedDelivery');",
        "actions.log=async step=>{if(step.id==='crash')process.exit(23);return {stable:step.id};};",
        "const worker=new Worker(process.env.RETRY_QUEUE,processManagedDelivery,JSON.parse(process.env.RETRY_OPTIONS));",
        "worker.on('active',()=>process.send('active'));",
        "worker.waitUntilReady().then(()=>process.send('ready'),()=>process.exit(8));",
        "worker.on('error',()=>process.exit(8));"
      ].join('\n');
      const child = spawn(process.execPath, ['-e', script], {
        env: { ...process.env, RETRY_SRC: resolve(__dirname, '../src'), RETRY_QUEUE: name,
          RETRY_BULLMQ: require.resolve('bullmq'), RETRY_OPTIONS: JSON.stringify(options) },
        windowsHide: true, stdio: ['ignore', 'ignore', 'ignore', 'ipc']
      });
      const milestones = [];
      child.on('message', message => milestones.push(message));
      const exited = new Promise((resolveExit, reject) => {
        child.once('error', reject);
        child.once('exit', resolveExit);
      });
      const timer = setTimeout(() => child.kill(), 7000);
      try {
        const code = await exited;
        if (code !== 23) {
          const observed = await queue.getJob(run.id);
          assert.equal(code, 23, JSON.stringify({ milestones, state: await observed.getState(),
            starts: observed.attemptsStarted, outcomes: observed.attemptsMade,
            processorStarts: (await readState(run)).attempts_started }));
        }
      } finally {
        clearTimeout(timer);
      }
      assert.equal((await readStep(run, 'crash')).status, 'running');
    }

    try {
      await events.waitUntilReady();
      const recovered = await fixture([{ id: 'first', type: 'log' }]);
      await pool.query("CREATE SEQUENCE test_finalization_fault;" +
        "CREATE FUNCTION test_finalize_once() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN " +
        "IF NEW.status='success' AND nextval('test_finalization_fault')=1 THEN " +
        "RAISE EXCEPTION USING ERRCODE='40001', MESSAGE='fixture serialization fault'; END IF; RETURN NEW; END $$;" +
        "CREATE TRIGGER test_finalize_once BEFORE UPDATE ON executions FOR EACH ROW EXECUTE FUNCTION test_finalize_once()");
      const invocations = [];
      registry.log = async step => { invocations.push(step.id); return { stable: step.id }; };
      await startWorker();
      const recoveringJob = await enqueue(recovered);
      await recoveringJob.waitUntilFinished(events, 6000);
      assert.deepEqual(invocations, ['first']);
      assert.equal((await readState(recovered)).attempts_started, 2);
      assert.deepEqual((await readStep(recovered, 'first')).output, { stable: 'first' });
      const completedJob = await queue.getJob(recovered.id);
      assert.equal(completedJob.attemptsMade, 2);
      assert.equal(completedJob.attemptsStarted, 2);
      await processManagedDelivery(completedJob);
      assert.deepEqual(invocations, ['first']);
      assert.equal((await readState(recovered)).attempts_started, 2);
      await pool.query('DROP TRIGGER test_finalize_once ON executions');

      const permanent = await fixture([{ id: 'unsupported', type: 'unknown' }]);
      await assert.rejects((await enqueue(permanent)).waitUntilFinished(events, 5000), /step_failed/);
      assert.equal((await queue.getJob(permanent.id)).attemptsStarted, 1);
      assert.equal((await readState(permanent)).failure_code, 'step_failed');
      await assert.rejects(processManagedDelivery(await queue.getJob(permanent.id)), /step_failed/);
      assert.equal((await readState(permanent)).attempts_started, 1);

      const exhaustedStep = await fixture([{ id: 'spent', type: 'log' }]);
      const stepClaim = await checkpoints.claimExecution(exhaustedStep.data, exhaustedStep.id);
      await checkpoints.loadCheckpoints(stepClaim, stepClaim.workflow_snapshot.steps);
      await checkpoints.startAction(stepClaim, 'spent');
      await pool.query("UPDATE execution_steps SET retry_count=3 WHERE execution_id=$1", [stepClaim.id]);
      await expire(exhaustedStep);
      await assert.rejects((await enqueue(exhaustedStep)).waitUntilFinished(events, 5000), /step_failed/);
      assert.equal((await readStep(exhaustedStep, 'spent')).retry_count, 3);
      assert.equal((await queue.getJob(exhaustedStep.id)).attemptsStarted, 1);
      assert.deepEqual(invocations, ['first']);

      const exhausted = await fixture([{ id: 'output', type: 'log' }]);
      await pool.query("CREATE FUNCTION test_block_finalization() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN " +
        "IF NEW.status='success' OR (NEW.status='failed' AND TG_ARGV[0]='all') THEN " +
        "RAISE EXCEPTION USING ERRCODE='08006', MESSAGE='fixture PostgreSQL connection failure'; END IF; RETURN NEW; END $$;" +
        "CREATE TRIGGER test_block_finalization BEFORE UPDATE ON executions FOR EACH ROW EXECUTE FUNCTION test_block_finalization('success')");
      await assert.rejects((await enqueue(exhausted, true)).waitUntilFinished(events, 7000), /infrastructure_retry_exhausted/);
      assert.equal((await queue.getJob(exhausted.id)).attemptsMade, 5);
      assert.equal((await queue.getJob(exhausted.id)).attemptsStarted, 5);
      const terminal = await readState(exhausted);
      assert.equal(terminal.status, 'failed');
      assert.equal(terminal.failure_code, 'infrastructure_retry_exhausted');
      assert.equal(terminal.attempts_started, 5);
      const evidence = (await pool.query(
        'SELECT queue_attempts_made, queue_attempts_started FROM execution_failures WHERE execution_id=$1',
        [exhausted.data.executionId])).rows[0];
      assert.deepEqual(evidence, { queue_attempts_made: 4, queue_attempts_started: 5 });
      assert.deepEqual(invocations, ['first', 'output']);

      await pool.query("DROP TRIGGER test_block_finalization ON executions;" +
        "CREATE TRIGGER test_block_finalization BEFORE UPDATE ON executions FOR EACH ROW EXECUTE FUNCTION test_block_finalization('all')");
      const unavailable = await fixture([{ id: 'durable', type: 'log' }]);
      await assert.rejects((await enqueue(unavailable, true)).waitUntilFinished(events, 7000), /infrastructure_retry_exhausted/);
      assert.equal((await queue.getJob(unavailable.id)).attemptsStarted, 5);
      assert.equal((await readState(unavailable)).status, 'running');
      assert.deepEqual((await readStep(unavailable, 'durable')).output, { stable: 'durable' });
      assert.equal((await readState(unavailable)).attempts_started, 5);
      await pool.query('DROP TRIGGER test_block_finalization ON executions');
      await expire(unavailable);
      // PostgreSQL refuses the sixth claim independently of any Redis delivery counter.
      assert.equal(await checkpoints.claimExecution(unavailable.data, unavailable.id), undefined);
      await reconcileExecutions(session);
      assert.equal((await readState(unavailable)).attempts_started, 5);
      assert.equal((await readState(unavailable)).failure_code, 'infrastructure_retry_exhausted');
      await stopWorker();

      const stalled = await fixture([{ id: 'saved', type: 'log' }, { id: 'crash', type: 'log', depends_on: ['saved'] }]);
      const stalledJob = await enqueue(stalled);
      await crashWorker(stalled);
      const before = await readState(stalled);
      const saved = await readStep(stalled, 'saved');
      assert.equal((await queue.getJob(stalled.id)).attemptsMade, 0);
      assert.equal((await queue.getJob(stalled.id)).attemptsStarted, 1);
      await expire(stalled);
      let recoveredInputs;
      registry.log = async (step, context) => {
        invocations.push(step.id);
        recoveredInputs = context.dependencyOutputs;
        return { stable: step.id };
      };
      await startWorker();
      await stalledJob.waitUntilFinished(events, 9000);
      assert.equal((await queue.getJob(stalled.id)).attemptsStarted, 2);
      assert.equal((await queue.getJob(stalled.id)).attemptsMade, 1);
      assert.deepEqual((await readState(stalled)).started_at, before.started_at);
      assert.deepEqual(await readStep(stalled, 'saved'), saved);
      assert.equal(invocations.includes('saved'), false);
      assert.deepEqual(recoveredInputs, { saved: { stable: 'saved' } });
      assert.equal((await readStep(stalled, 'crash')).retry_count, 1);
      await stopWorker();

      const twice = await fixture([{ id: 'crash', type: 'log' }]);
      const twiceJob = await enqueue(twice);
      await crashWorker(twice);
      await expire(twice);
      await crashWorker(twice);
      await startWorker();
      await assert.rejects(twiceJob.waitUntilFinished(events, 9000), /stalled more than allowable limit/);
      assert.equal((await readState(twice)).attempts_started, 2);
      assert.equal((await readState(twice)).status, 'running');
      await expire(twice);
      await reconcileExecutions(session);
      assert.equal((await readState(twice)).failure_code, 'terminal_stall');
      assert.equal((await readState(twice)).attempts_started, 2);
    } finally {
      await stopWorker();
      await Promise.all([events.close(), queue.close(), session.close(), appPool.end()]);
    }
  })
);
