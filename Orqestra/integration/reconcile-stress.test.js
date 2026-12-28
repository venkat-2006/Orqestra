const assert = require('node:assert/strict');
const { test } = require('node:test');
const { withDatabase } = require('./environment');
const { runMigrations } = require('../src/config/migrations');

test('reconciliation makes bounded progress past contention and rechecks changed evidence', { timeout: 20000 }, () =>
  withDatabase('stress', async (pool, url) => {
    process.env.DATABASE_URL = url;
    await runMigrations(pool, { apply: true });
    await pool.query("INSERT INTO users (email,password_hash) VALUES ('stress@example.test','');" +
      "INSERT INTO workflows (user_id,name,trigger_type,config) VALUES (1,'batch','manual','{\"steps\":[]}');");
    const { reconcileExecutions } = require('../src/deadletter/reconciler');
    const { claimExecution } = require('../src/modules/execution/checkpoint.model');
    const db = require('../src/config/db');
    const { createQueueSession } = require('../src/queue/queueSession');
    const session = createQueueSession({
      host: '127.0.0.1', port: Number(process.env.ORQESTRA_TEST_REDIS_PORT),
      password: process.env.ORQESTRA_TEST_REDIS_PASSWORD
    }, 'stress-' + process.env.ORQESTRA_TEST_ID);
    try {
      await pool.query(`
        INSERT INTO executions (workflow_id,user_id,status,execution_version,workflow_snapshot)
          SELECT 1,1,'queued',1,'{"steps":[]}'::jsonb FROM generate_series(1,34);
        UPDATE executions SET queue_job_id='execution-' || id;
        INSERT INTO execution_outbox (execution_id,kind,published_at)
          SELECT id,'execution.enqueue',NOW()-INTERVAL '2 minutes' FROM executions;
      `);
      const client = await pool.connect();
      let first;
      try {
        await client.query('BEGIN');
        await client.query('UPDATE executions SET status=status WHERE id=1');
        first = await reconcileExecutions(session);
        assert.equal(first.cursor, 25);
        assert.equal(first.deferredLocks, 1);
        assert.equal((await pool.query('SELECT count(*) FROM execution_failures')).rows[0].count, '24');
      } finally {
        await client.query('ROLLBACK');
        client.release();
      }

      const actualQueue = await session.queue('workflow-execution');
      let observations = 0;
      const changing = {
        async queue() {
          return {
            async getJob(id) {
              if (id === 'execution-26' && ++observations === 2) {
                await actualQueue.add('execute-workflow', { executionId: 26, workflowId: 1, userId: 1 }, { jobId: id });
              }
              if (id === 'execution-27') {
                await claimExecution({ executionId: 27, workflowId: 1, userId: 1 }, id);
              }
              return actualQueue.getJob(id);
            }
          };
        }
      };
      assert.equal((await reconcileExecutions(changing, first.cursor)).cursor, 0);
      assert.equal((await pool.query('SELECT count(*) FROM execution_failures')).rows[0].count, '31');
      const fair = (await pool.query('SELECT status FROM executions WHERE id IN (1,26,27,34) ORDER BY id')).rows;
      assert.deepEqual(fair.map(row => row.status), ['queued','queued','running','failed']);
      await Promise.all([reconcileExecutions(session), reconcileExecutions(session)]);
      assert.equal((await pool.query('SELECT count(*) FROM execution_failures')).rows[0].count, '32');
      assert.equal((await pool.query("SELECT count(*) FROM execution_outbox WHERE kind='dlq.publish'")).rows[0].count, '32');
    } finally {
      await session.close();
      await db.end();
    }
  })
);
