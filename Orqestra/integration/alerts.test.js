const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { withDatabase } = require('./environment');
const { runMigrations } = require('../src/config/migrations');

test('alert discovery is deduplicated, concurrent sending is fenced, and uncertain delivery is never repeated',
  () => withDatabase('alerts', async (pool, url) => {
    await runMigrations(pool, { apply: true });
    Object.assign(process.env, { DATABASE_URL: url, HTTP_ALLOWED_ORIGINS: 'https://slack.com',
      EXECUTION_ALERTS_ENABLED: 'true', ALERT_DASHBOARD_ORIGIN: 'https://alerts.example.test',
      REDIS_PREFIX: 'alerts-' + process.env.ORQESTRA_TEST_ID });
    const { discover, maintain, dispatchAlert } = require('../src/modules/execution/executionAlerts');
    const db = require('../src/config/db');
    const configuration = { integration: 'slack-message', url: 'https://slack.com/api/chat.postMessage',
      channel: 'C12345678', credential: { id: randomUUID(), version: 1 } };
    const origin = 'https://alerts.example.test';
    const { signToken } = require('../src/utils/jwt');
    const app = require('../src/api').createApi();
    const preferences = () => pool.query("UPDATE execution_alert_preferences SET next_send_at=now()-interval '1 minute'");
    const append = (code, version = 1) => pool.query(`
      INSERT INTO executions (workflow_id,user_id,status,failure_code,execution_version,finished_at)
      VALUES (1,1,'failed',$1,$2,clock_timestamp()) RETURNING id`, [code, version]).then(result => result.rows[0].id);
    const details = async id => (await pool.query(
      'SELECT state,attempts FROM execution_alert_deliveries WHERE execution_id=$1', [id])).rows[0];
    const resolve = async (owner, ref, target) => {
      assert.equal(owner, 1);
      assert.deepEqual(ref, configuration.credential);
      assert.equal(target, 'https://slack.com');
      return randomUUID();
    };
    try {
      await pool.query(`INSERT INTO users (email,password_hash) VALUES ('alerts@example.test',''),('stranger@example.test','');
        INSERT INTO workflows (user_id,name,trigger_type,config) VALUES (1,'private text','manual','{"steps":[]}');`);
      const older = await append('step_failed');
      await pool.query(`INSERT INTO execution_alert_preferences (user_id,enabled,configuration)
        VALUES (1,true,$1)`, [configuration]);
      const legacy = await append('step_failed', null);
      const failed = await append('step_failed');
      await Promise.all([discover(), discover()]);
      let sends = 0;
      const send = async step => {
        sends++;
        assert.equal(step.body.text,
          'Orqestra: Workflow failed. Workflow #1, execution #' + failed + '. ' + origin + '/dashboard/#executions/' + failed);
        throw new Error('Synthetic ambiguous outcome');
      };
      const dispatched = await Promise.all(Array.from({ length: 4 }, () => dispatchAlert(origin, { resolve, send })));
      assert.equal(dispatched.filter(Boolean).length, 1);
      assert.equal(sends, 1);
      assert.deepEqual(await details(failed), { state: 'uncertain', attempts: 1 });
      assert.equal(await details(older), undefined);
      assert.equal(await details(legacy), undefined);
      await pool.query('UPDATE execution_alert_preferences SET retry_exhaustion_only=true');
      const filtered = await append('step_failed');
      const limited = await append('processor_budget_exhausted');
      await discover();
      assert.equal(await details(filtered), undefined);
      for (let attempt = 1; attempt <= 3; attempt++) {
        await preferences();
        await pool.query("UPDATE execution_alert_deliveries SET ready_at=now()-interval '1 minute' WHERE execution_id=$1", [limited]);
        assert.equal(await dispatchAlert(origin, { resolve, send: async () => {
          throw Object.assign(new Error('Provider rejected'), { providerRateLimited: true, providerRetryAfter: 120 });
        } }), true);
        assert.deepEqual(await details(limited), { state: attempt < 3 ? 'pending' : 'exhausted', attempts: attempt });
      }
      const crashed = await append('infrastructure_retry_exhausted');
      await discover();
      await pool.query(`UPDATE execution_alert_deliveries SET state='sending', attempts=1,
        ready_at=now()-interval '1 minute' WHERE execution_id=$1`, [crashed]);
      await maintain();
      await preferences();
      assert.deepEqual(await details(crashed), { state: 'uncertain', attempts: 1 });
      assert.equal(await dispatchAlert(origin, { resolve, send }), false);
      assert.equal((await pool.query("SELECT count(*)::int AS total FROM executions WHERE status='failed'")).rows[0].total, 6);
      const list = id => app.inject({ url: '/execution-alerts', headers: { authorization: 'Bearer ' + signToken({ id }) } });
      const owner = await list(1);
      assert.equal(owner.statusCode, 200);
      assert.equal(owner.json().deliveries.length, 3);
      const stranger = await list(2);
      assert.equal(stranger.statusCode, 200);
      assert.deepEqual(stranger.json().deliveries, []);
      assert.equal(stranger.json().preference.enabled, false);
      await pool.query(`UPDATE execution_alert_deliveries SET finished_at=now()-interval '31 days' WHERE execution_id=$1`, [failed]);
      await pool.query("UPDATE executions SET finished_at=now()-interval '31 days' WHERE id=$1", [failed]);
      await maintain();
      await discover();
      assert.equal(await details(failed), undefined);
    } finally {
      await app.close();
      await db.end();
    }
  }));
