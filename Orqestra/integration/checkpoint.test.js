const assert = require('node:assert/strict');
const { test } = require('node:test');
const { spawnSync } = require('node:child_process');
const { resolve } = require('node:path');
const { withDatabase } = require('./environment');
const { runMigrations } = require('../src/config/migrations');

test('managed checkpoint recovery with disposable PostgreSQL', { timeout: 20000 }, () =>
  withDatabase('checkpoint', async (pool, url) => {
    process.env.DATABASE_URL = url;
    process.env.HTTP_ALLOWED_ORIGINS = 'https://service.example';
    process.env.HTTP_IDEMPOTENT_ENDPOINTS = 'POST https://service.example/stable';
    await runMigrations(pool, { apply: true });
    await pool.query("INSERT INTO users (email,password_hash) VALUES ('checkpoint@example.test','')");

    const appPool = require('../src/config/db');
    const { acceptManual } = require('../src/modules/execution/executionDispatch');
    const model = require('../src/modules/execution/checkpoint.model');
    const registry = require('../src/engine/actionRegistry');
    const { executeManagedJob } = require('../src/engine/dag/managedExecutor');

    async function fixture(steps, inputs, supplied) {
      const { rows: [workflow] } = await pool.query(
        "INSERT INTO workflows (user_id,name,trigger_type,config) VALUES (1,'fixture','manual',$1) RETURNING id",
        [{ steps, ...(inputs && { inputs }) }]
      );
      const executionId = await acceptManual(workflow.id, 1, undefined, undefined, supplied);
      return { id: 'execution-' + executionId, data: { executionId, workflowId: workflow.id, userId: 1 } };
    }

    const getExecution = async job => (await pool.query('SELECT * FROM executions WHERE id=$1',
      [job.data.executionId])).rows[0];
    const getSteps = async job => new Map((await pool.query(
      'SELECT * FROM execution_steps WHERE execution_id=$1', [job.data.executionId]
    )).rows.map(row => [row.step_id, row]));
    const expire = job => pool.query("UPDATE executions SET claim_expires_at=NOW()-INTERVAL '1 second' WHERE id=$1",
      [job.data.executionId]);

    function crashDuring(job, stepType, stepId, contract = process.env.HTTP_IDEMPOTENT_ENDPOINTS) {
      const script = [
        "const root=process.env.CHECKPOINT_SRC;",
        "const registry=require(root+'/engine/actionRegistry');",
        "const pool=require(root+'/config/db');",
        "const job=JSON.parse(process.env.FIXTURE_JOB);",
        "registry.log=async step=>({ id:step.id });",
        "registry[process.env.CRASH_TYPE]=async (step, options)=>{",
        "if(step.id!==process.env.CRASH_STEP) return {id:step.id};",
        "const {rows:[r]}=await pool.query('SELECT status,action_started_at,action_idempotency_key FROM execution_steps WHERE execution_id=$1 AND step_id=$2',[job.data.executionId, step.id]);",
        "if(r.status!=='running'||!r.action_started_at||r.action_idempotency_key!==options.idempotencyKey) process.exit(8);",
        "process.exit(23);",
        "};",
        "require(root+'/engine/dag/managedExecutor').executeManagedJob(job).then(()=>process.exit(7),()=>process.exit(9));"
      ].join('\n');
      const child = spawnSync(process.execPath, ['-e', script], {
        env: { ...process.env, HTTP_IDEMPOTENT_ENDPOINTS: contract, CHECKPOINT_SRC: resolve(__dirname, '../src'),
          FIXTURE_JOB: JSON.stringify(job), CRASH_TYPE: stepType, CRASH_STEP: stepId },
        timeout: 8000
      });
      assert.equal(child.status, 23);
    }

    try {
      const parameters = await fixture([
        { id: 'parameters', type: 'workflow-inputs' },
        { id: 'result', type: 'select-fields', fields: ['region', 'days'], depends_on: ['parameters'] }
      ], [{ name: 'region', type: 'string', required: true }, { name: 'days', type: 'integer', default: 7 }], { region: 'west' });
      await pool.query("UPDATE workflows SET config='{\"steps\":[]}' WHERE id=$1", [parameters.data.workflowId]);
      assert.equal((await executeManagedJob(parameters)).success, true);
      assert.deepEqual((await getSteps(parameters)).get('result').output, { values: { region: 'west', days: 7 }, missing: [] });

      const branching = await fixture([
        { id: 'input', type: 'workflow-inputs' },
        { id: 'decision', type: 'branch', depends_on: ['input'], condition: { field: 'amount', operator: 'greater-than', value: 5 } },
        { id: 'selected', type: 'log', depends_on: ['decision'], when: { branch: 'decision', path: 'then' } },
        { id: 'skipped', type: 'log', depends_on: ['decision'], when: { branch: 'decision', path: 'else' } },
        { id: 'joined', type: 'collect', depends_on: ['selected', 'skipped'], join: 'any-selected' }
      ], [{ name: 'amount', type: 'integer', required: true }], { amount: 12 });
      crashDuring(branching, 'log', 'selected');
      const priorDecision = (await getSteps(branching)).get('decision');
      assert.deepEqual(priorDecision.output, { selected: 'then' });
      await expire(branching);
      assert.equal((await executeManagedJob(branching)).success, true);
      const resumed = await getSteps(branching);
      assert.deepEqual(resumed.get('decision'), priorDecision);
      assert.equal(resumed.get('selected').retry_count, 1);
      assert.equal(resumed.get('skipped').status, 'skipped');
      assert.deepEqual(Object.keys(resumed.get('joined').output), ['selected']);

      const parallel = await fixture([
        { id: 'join', type: 'log', depends_on: ['left', 'right'] },
        { id: 'left', type: 'log' }, { id: 'right', type: 'log' }
      ]);
      await pool.query("UPDATE workflows SET config='{\"steps\":[]}' WHERE id=$1", [parallel.data.workflowId]);
      let release;
      let bothStarted;
      const barrier = new Promise(resolve => { release = resolve; });
      const both = new Promise(resolve => { bothStarted = resolve; });
      const invoked = [];
      registry.log = async step => {
        invoked.push(step.id);
        if (step.id !== 'join') {
          if (invoked.length === 2) bothStarted();
          await barrier;
        }
        return { label: step.id };
      };
      const execution = executeManagedJob(parallel);
      try {
        await Promise.race([both, execution.then(() => { throw new Error('Parallel handlers did not start'); })]);
        const active = await getExecution(parallel);
        const claim = { id: active.id, claim_token: active.claim_token };
        assert.equal(await model.claimExecution(parallel.data, parallel.id), undefined);
        const stepRows = await getSteps(parallel);
        assert.ok(stepRows.get('left').action_started_at && stepRows.get('right').action_started_at);
        assert.equal(stepRows.get('join').status, 'pending');
        assert.equal((await model.loadCheckpoints(claim, active.workflow_snapshot.steps)).size, 3);
        await assert.rejects(model.finishExecution(claim, 3), /unresolved checkpoints/);
        assert.deepEqual(new Set(invoked), new Set(['left', 'right']));
      } finally {
        release();
        assert.deepEqual(await execution, { success: true, failureCode: null });
      }
      assert.equal(invoked.at(-1), 'join');
      assert.deepEqual((await getSteps(parallel)).get('join').output, { label: 'join' });

      const interrupted = await fixture([
        { id: 'last', type: 'log', depends_on: ['skipped'] },
        { id: 'skipped', type: 'log', depends_on: ['external'] },
        { id: 'external', type: 'http', method: 'POST', url: 'https://service.example/unconfirmed', depends_on: ['first'] },
        { id: 'first', type: 'log' },
        { id: 'independent', type: 'log', depends_on: ['first'] }
      ]);
      crashDuring(interrupted, 'http', 'external');
      const before = await getExecution(interrupted);
      const beforeSteps = await getSteps(interrupted);
      assert.equal(beforeSteps.get('first').status, 'success');
      assert.equal(beforeSteps.get('external').status, 'running');
      await expire(interrupted);
      const stale = { id: before.id, claim_token: before.claim_token };
      const newClaim = await model.claimExecution(interrupted.data, interrupted.id);
      assert.notEqual(newClaim.claim_token, stale.claim_token);
      await assert.rejects(model.recordStep(stale, 'external', 'failed'), model.LostClaimError);
      await assert.rejects(model.renewClaim(stale), model.LostClaimError);
      await assert.rejects(model.finishExecution(stale, 5), model.LostClaimError);
      await expire(interrupted);
      let unexpectedCalls = 0;
      registry.http = () => { unexpectedCalls++; return { unexpected: true }; };
      registry.log = step => {
        assert.equal(step.id, 'independent');
        return { recovered: true };
      };
      assert.deepEqual(await executeManagedJob(interrupted), { success: false, failureCode: 'external_outcome_uncertain' });
      const afterSteps = await getSteps(interrupted);
      assert.equal(afterSteps.get('external').status, 'uncertain');
      assert.equal(unexpectedCalls, 0);
      assert.equal(afterSteps.get('skipped').status, 'skipped');
      assert.equal(afterSteps.get('last').status, 'skipped');
      assert.equal(afterSteps.get('independent').status, 'success');
      assert.deepEqual(afterSteps.get('first'), beforeSteps.get('first'));
      assert.deepEqual((await getExecution(interrupted)).started_at, before.started_at);

      const replay = await fixture([{ id: 'keyed', type: 'http', method: 'POST', url: 'https://service.example/stable' }]);
      crashDuring(replay, 'http', 'keyed');
      const started = (await getSteps(replay)).get('keyed');
      assert.match(started.action_idempotency_key, /^[a-f0-9-]{36}$/);
      await expire(replay);
      registry.http = (_step, options) => {
        assert.equal(options.idempotencyKey, started.action_idempotency_key);
        return { confirmed: true };
      };
      assert.ok((await executeManagedJob(replay)).success);
      const completed = (await getSteps(replay)).get('keyed');
      assert.equal(completed.retry_count, 1);
      assert.deepEqual(completed.started_at, started.started_at);
      assert.deepEqual(completed.action_replay_until, started.action_replay_until);
      assert.deepEqual(completed.output, { confirmed: true });

      const expired = await fixture([{ id: 'keyed', type: 'http', method: 'POST', url: 'https://service.example/stable' }]);
      crashDuring(expired, 'http', 'keyed');
      await expire(expired);
      await pool.query("UPDATE execution_steps SET action_replay_until=NOW()-INTERVAL '1 second' WHERE execution_id=$1",
        [expired.data.executionId]);
      registry.http = () => { unexpectedCalls++; return { unexpected: true }; };
      assert.equal((await executeManagedJob(expired)).failureCode, 'external_outcome_uncertain');
      assert.equal(unexpectedCalls, 0);

      const unkeyed = await fixture([{ id: 'previously-unkeyed', type: 'http', method: 'POST', url: 'https://service.example/stable' }]);
      const firstClaim = await model.claimExecution(unkeyed.data, unkeyed.id);
      await model.loadCheckpoints(firstClaim, firstClaim.workflow_snapshot.steps);
      await model.startAction(firstClaim, 'previously-unkeyed', false);
      await expire(unkeyed);
      assert.equal((await executeManagedJob(unkeyed)).failureCode, 'external_outcome_uncertain');
      assert.equal(unexpectedCalls, 0);

      const changed = await fixture([{ id: 'changed', type: 'http', method: 'POST', url: 'https://service.example/stable' }]);
      crashDuring(changed, 'http', 'changed', 'POST https://service.example/stable previous-revision');
      await expire(changed);
      assert.equal((await executeManagedJob(changed)).failureCode, 'external_outcome_uncertain');
      assert.equal(unexpectedCalls, 0);

      const preRevision = await fixture([{ id: 'old-key', type: 'http', method: 'POST', url: 'https://service.example/stable' }]);
      crashDuring(preRevision, 'http', 'old-key');
      await pool.query('UPDATE execution_steps SET action_contract_id=NULL WHERE execution_id=$1',
        [preRevision.data.executionId]);
      await expire(preRevision);
      assert.equal((await executeManagedJob(preRevision)).failureCode, 'external_outcome_uncertain');
      assert.equal(unexpectedCalls, 0);
    } finally {
      await appPool.end();
    }
  })
);
