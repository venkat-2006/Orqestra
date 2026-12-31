const assert = require('node:assert/strict');
const { test } = require('node:test');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { withDatabase } = require('./environment');
const { runMigrations } = require('../src/config/migrations');
const { allocatePorts, waitFor } = require('./process-fixtures');

test('local management starts once, rejects stale status, recovers and drains all five isolated roles', { timeout: 180000 },
  () => withDatabase('localmanagement', async (pool, url) => {
    await runMigrations(pool, { apply: true });
    const [api, worker, scheduler, control] = await allocatePorts(4);
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'orqestra-local-test-'));
    const script = path.resolve(__dirname, '../scripts/manage-local.js');
    const env = { ...process.env, ORQESTRA_PROFILE: 'production', DATABASE_URL: url,
      API_SIGNUP_ENABLED: 'false', SCHEDULER_ENABLED: 'false', WEBHOOKS_ENABLED: 'false',
      DASHBOARD_ENABLED: 'false', EXECUTION_ALERTS_ENABLED: 'false', ORQESTRA_HOSTED_STAGING: 'false',
      PORT: String(api), WORKER_HEALTH_PORT: String(worker), SCHEDULER_HEALTH_PORT: String(scheduler),
      ORQESTRA_LOCAL_CONTROL_PORT: String(control), ORQESTRA_LOCAL_STATE_DIR: dir,
      REDIS_PREFIX: 'local-' + process.env.ORQESTRA_TEST_ID };
    const command = async action => {
      const { stdout } = await promisify(execFile)(process.execPath, [script, action], {
        env, windowsHide: true, timeout: 120000
      });
      return stdout.trim().split('\n').filter(Boolean).map(line => JSON.parse(line)).at(-1);
    };
    try {
      await fs.writeFile(path.join(dir, 'supervisor-00000000-0000-0000-0000-000000000000.lock'), '');
      assert.equal((await command('status')).state, 'stopped_or_unmanaged');
      assert.equal((await command('dependencies')).redis, 'ready');
      const first = await command('recover');
      assert.equal(first.state, 'running');
      assert.equal(Object.keys(first.roles).length, 5);
      assert.ok(Object.values(first.roles).every(row => row.running && Number.isInteger(row.pid)));
      assert.deepEqual(await command('start'), first);
      const next = await command('restart');
      assert.equal(next.state, 'running');
      assert.notEqual(next.supervisor_pid, first.supervisor_pid);
      assert.equal((await command('stop')).state, 'stopped_or_unmanaged');
      await waitFor(() => fetch('http://127.0.0.1:' + api + '/ready').then(() => false, () => true), 'API closed after drain');
      assert.equal((await command('stop')).state, 'stopped_or_unmanaged');
    } catch (error) {
      const supervisor = await fs.readFile(path.join(dir, 'supervisor.log'), 'utf8').catch(() => '');
      const safe = supervisor.split(/\r?\n/).filter(line =>
        /^\{"profile":|^Application readiness|^Authenticated dependency|^Preflight failed|^An application port|^A service exited/.test(line));
      assert.fail(error.message + '\n' + safe.join('\n'));
    } finally {
      await command('stop');
      await fs.rm(dir, { recursive: true, force: true, maxRetries: 3 });
    }
  }));
