const assert = require('node:assert/strict');
const { test } = require('node:test');
const { withDatabase } = require('./environment');
const { runMigrations } = require('../src/config/migrations');

test('daily admission is atomic across workflows and preserves idempotent receipts', () =>
  withDatabase('quota', async (pool, url) => {
    await runMigrations(pool, { apply: true });
    process.env.DATABASE_URL = url;
    process.env.EXECUTION_DAILY_QUOTA = '1';
    const { acceptManual, acceptOccurrence } = require('../src/modules/execution/executionDispatch');
    const runtime = require('../src/config/db');
    try {
      await pool.query(`INSERT INTO users (email, password_hash)
        VALUES ('one@example.test',''), ('two@example.test','');
        INSERT INTO workflows (user_id,name,trigger_type,config) VALUES
        (1,'one','manual','{"steps":[]}'), (1,'also one','manual','{"steps":[]}'), (2,'two','manual','{"steps":[]}');
        INSERT INTO workflows (user_id,name,trigger_type,config,cron_expression,next_run_at) VALUES
        (1,'cron one','cron','{"steps":[]}','* * * * *',now() - interval '1 minute');`);
      const denied = async () => { throw new Error('fixture admission denied'); };
      await assert.rejects(acceptManual(1, 1, 'denied', denied), /fixture admission denied/);
      assert.equal((await pool.query('SELECT count(*)::int AS n FROM execution_daily_quota')).rows[0].n, 0);
      const results = await Promise.allSettled([
        acceptManual(1, 1, 'workflow-one'), acceptManual(2, 1, 'workflow-two')
      ]);
      const winner = results.findIndex(result => result.status === 'fulfilled');
      assert.ok(winner >= 0);
      assert.equal(results[1 - winner].reason?.statusCode, 429);
      assert.equal(await acceptManual(winner + 1, 1, ['workflow-one', 'workflow-two'][winner], denied), results[winner].value);
      assert.ok(await acceptManual(3, 2, 'first') > 0);
      const { rows: [{ occurrence }] } = await pool.query('SELECT next_run_at::text AS occurrence FROM workflows WHERE id=4');
      assert.equal(await acceptOccurrence(4, occurrence), null);
      assert.equal((await pool.query('SELECT next_run_at > now() AS advanced, last_run_at FROM workflows WHERE id=4')).rows[0].advanced, true);
      assert.equal((await pool.query('SELECT last_run_at FROM workflows WHERE id=4')).rows[0].last_run_at, null);
      assert.equal((await pool.query('SELECT count(*)::int AS n FROM execution_outbox')).rows[0].n, 2);
      assert.equal((await pool.query('SELECT count(*)::int AS n FROM api_idempotency')).rows[0].n, 2);
      await pool.query("UPDATE execution_daily_quota SET utc_day=utc_day-1 WHERE user_id=1");
      assert.ok(await acceptManual(2 - winner, 1, 'next-window') > 0);
    } finally {
      await runtime.end();
    }
  }));
