const assert = require('node:assert/strict');
const { test } = require('node:test');
const { withDatabase } = require('./environment');
const { runMigrations } = require('../src/config/migrations');

test('concurrent workflow and active execution limits isolate owners and preserve receipts', () =>
  withDatabase('productionlimits', async (pool, url) => {
    await runMigrations(pool, { apply: true });
    Object.assign(process.env, { DATABASE_URL: url, WORKFLOW_OWNER_LIMIT: '2', EXECUTION_ACTIVE_OWNER_LIMIT: '2',
      EXECUTION_DAILY_QUOTA: '0' });
    const { createWorkflow } = require('../src/modules/workflow/workflow.model');
    const { acceptManual } = require('../src/modules/execution/executionDispatch');
    const runtime = require('../src/config/db');
    try {
      await pool.query("INSERT INTO users (email,password_hash) VALUES ('limits1@example.test',''),('limits2@example.test','')");
      const create = owner => createWorkflow(owner, 'Fixture', 'manual', { steps: [] }, null, null);
      const attempts = await Promise.allSettled(Array.from({ length: 10 }, () => create(1)));
      const workflows = attempts.filter(row => row.status === 'fulfilled').map(row => row.value);
      assert.equal(workflows.length, 2);
      assert.ok(attempts.filter(row => row.status === 'rejected').every(row => row.reason.statusCode === 409));
      const other = await create(2);
      await pool.query("INSERT INTO executions (workflow_id,user_id,status) VALUES ($1,1,'queued')", [workflows[0].id]);
      const receipts = await Promise.allSettled(Array.from({ length: 10 }, (_, i) =>
        acceptManual(workflows[i % 2].id, 1, 'limit-' + i)));
      assert.equal(receipts.filter(row => row.status === 'fulfilled').length, 2);
      assert.ok(receipts.filter(row => row.status === 'rejected').every(row => row.reason.statusCode === 429));
      const winner = receipts.findIndex(row => row.status === 'fulfilled');
      const accepted = receipts[winner].value;
      assert.equal(await acceptManual(workflows[winner % 2].id, 1, 'limit-' + winner), accepted);
      assert.ok(await acceptManual(other.id, 2, 'other') > 0);
      await pool.query("UPDATE executions SET status='success' WHERE id=$1", [accepted]);
      assert.ok(await acceptManual(workflows[0].id, 1, 'capacity-released') > 0);
      assert.equal((await pool.query('SELECT count(*)::int AS count FROM api_idempotency')).rows[0].count, 4);
    } finally {
      await runtime.end();
    }
  }));
