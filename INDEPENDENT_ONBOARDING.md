# Independent Orqestra onboarding

Use a fresh Windows or Linux host with synthetic data and no inbound access. Use Node.js 22.13+ or 24 LTS, npm, PostgreSQL 16 with its `psql` client, Redis 7, a TAR utility and a current browser. On Windows, PostgreSQL can run natively and Redis in WSL Ubuntu. On Linux, both services can run natively. The exercise needs no Docker or provider accounts. Start timing when you receive the files. Record dependency setup separately if you had to install them.

## 1. Obtain and install the evaluation archive

Ask Venkat for the private rc.13 tester bundle with `orqestra-1.0.0-rc.13.tgz`, `SHA256SUMS.txt`, this guide and two synthetic workflow examples. Obtain the expected digest from Venkat or the linked qualification record through a trusted channel. Work from the directory containing the archive and checksum. Use a fresh destination.

**Windows PowerShell**

```powershell
$archive = 'orqestra-1.0.0-rc.13.tgz'
$expected = (Get-Content SHA256SUMS.txt -TotalCount 1).Split(' ')[0]
if ((Get-FileHash $archive -Algorithm SHA256).Hash -ne $expected) { throw 'Archive checksum mismatch' }
New-Item -ItemType Directory ./orqestra-evaluation
tar.exe -xzf $archive -C ./orqestra-evaluation
Set-Location ./orqestra-evaluation/package
npm.cmd ci --omit=dev
```

**Linux**

```sh
sha256sum -c SHA256SUMS.txt &&
mkdir orqestra-evaluation &&
tar -xzf orqestra-1.0.0-rc.13.tgz -C orqestra-evaluation &&
cd orqestra-evaluation/package &&
npm ci --omit=dev
```

## 2. Configure the fresh installation

1. Provision a new loopback-only PostgreSQL database with SCRAM login. Run the following in an administrator's `psql` session on the **evaluation host only**. Use distinct, strong passwords at the protected prompts.

   ```sql
   CREATE ROLE orqestra_eval_owner LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE;
   CREATE ROLE orqestra_runtime LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE;
   \password orqestra_eval_owner
   \password orqestra_runtime
   CREATE DATABASE orqestra_eval OWNER orqestra_eval_owner;
   REVOKE CONNECT ON DATABASE orqestra_eval FROM PUBLIC;
   GRANT CONNECT ON DATABASE orqestra_eval TO orqestra_runtime;
   ```

   The bundled `DEPLOYMENT.sql` grants to the exact role name `orqestra_runtime`. Use a fresh PostgreSQL installation or an isolated cluster if that role already exists. Keep the owner and runtime credentials separate.

2. Configure a dedicated Redis service bound to `127.0.0.1` with protected mode, a unique password, append-only persistence and `maxmemory-policy noeviction`. Use port `6380` or set the port you provisioned. Verify the Windows host can connect to WSL Redis over loopback. Keep the Redis configuration and password private. Start both dependencies before running preflight.
3. Create an absolute, private directory outside the extracted package. On Windows use a directory restricted by ACL to the evaluation account and administrators. On Linux use `mkdir -m 700 "$HOME/orqestra-eval-private"`. Create a private `state` subdirectory with the same restrictions. From the package, run `node scripts/init-local-config.js <absolute-path-to-private-runtime.env>` with the actual unused path in quotes.
4. Edit that protected file. Set `DATABASE_URL` to the PostgreSQL runtime login for `orqestra_eval` and set `REDIS_PASSWORD`, `REDIS_PORT` and `ORQESTRA_LOCAL_STATE_DIR` to your provisioned values. Keep the generated secrets and disabled feature settings. In a **separate** protected file, set `MIGRATION_DATABASE_URL` to the owner login for the same new database. Percent-encode reserved characters in passwords in connection URLs. Quote values containing spaces or `#` in the env file. Use a fresh shell without conflicting application environment variables because shell variables take precedence over `--env-file`. The running services use only the runtime file.
5. From the archive's `package` directory run the commands below, replacing the quoted paths. Stop if the target database or role differs from the new evaluation setup. After migration, use `psql -W -h 127.0.0.1 -U orqestra_eval_owner -d orqestra_eval -v ON_ERROR_STOP=1 -f DEPLOYMENT.sql` to apply the bundled least-privilege grants. Then run the last preflight command. See the bundled `PRODUCTION.md` for dependency and trust settings.

   ```text
   node --env-file="absolute/path/to/runtime.env" scripts/preflight.js --dependencies-only
   node --env-file="absolute/path/to/migration.env" scripts/migrate.js status
   node --env-file="absolute/path/to/migration.env" scripts/migrate.js apply
   node --env-file="absolute/path/to/runtime.env" scripts/preflight.js
   ```

## 3. Enroll the first account and start all five roles

On either platform, temporarily set `API_SIGNUP_ENABLED=true` in the private runtime file. With only loopback access and no proxy, run `node --env-file="absolute/path/to/runtime.env" scripts/service.js api` in the foreground. Open [the local workspace](http://127.0.0.1:3001/dashboard/), choose **Register**, and create one authorized test account with a unique password. Stop that API with Ctrl+C, set `API_SIGNUP_ENABLED=false` again, and then start the supervised group:

```text
node --env-file="absolute/path/to/runtime.env" scripts/manage-local.js start
node --env-file="absolute/path/to/runtime.env" scripts/manage-local.js status
```

Confirm the API, worker, dispatcher, DLQ consumer and scheduler process are running. The scheduler stays paused. Check [readiness](http://127.0.0.1:3001/ready), sign in and confirm **Register** has disappeared. Linux long-running deployments can use the bundled systemd units described in the production runbook.

## 4. Run a workflow from the workspace and SDK

1. Under **Workflows → Import workflow**, select `examples/log-workflow.yaml` from the package. Open the saved workflow and choose **Run saved workflow**. In **Executions**, open the result and confirm the `hello` checkpoint succeeded. Note the workflow ID and execution ID.
2. In **Settings → Developer API keys**, create a short-lived key for that workflow with `execution:trigger` and `execution:read`. Copy the once-displayed value directly into a protected file outside the package as `ORQESTRA_TEST_API_KEY`. In that file also set `ORQESTRA_TEST_WORKFLOW_ID` and a unique `ORQESTRA_TEST_EVENT_ID`. Use the same event ID for a replay and a new one for a different event.
3. Save the following as `sdk-smoke.cjs` in the extracted package. Run `node --env-file="absolute/path/to/sdk-test.env" sdk-smoke.cjs` twice. Both calls should print the same execution ID, a successful status and a successful checkpoint. The SDK comes from the archive.

   ```js
   const assert = require('node:assert/strict');
   const { OrqestraClient } = require('./sdk');

   async function main() {
     const { ORQESTRA_TEST_API_KEY, ORQESTRA_TEST_WORKFLOW_ID, ORQESTRA_TEST_EVENT_ID } = process.env;
     assert.ok(ORQESTRA_TEST_API_KEY && ORQESTRA_TEST_WORKFLOW_ID && ORQESTRA_TEST_EVENT_ID);
     const client = new OrqestraClient({
       origin: process.env.ORQESTRA_API_ORIGIN || 'http://127.0.0.1:3001',
       apiKey: ORQESTRA_TEST_API_KEY
     });
     const { execution_id } = await client.triggerWorkflow(ORQESTRA_TEST_WORKFLOW_ID, {
       idempotencyKey: ORQESTRA_TEST_EVENT_ID
     });
     const { execution, steps } = await client.waitForExecution(execution_id, {
       intervalMs: 1_000, deadlineMs: 30_000
     });
     assert.equal(execution.status, 'success');
     assert.ok(steps.some(step => step.step_id === 'hello' && step.status === 'success'));
     console.log({ executionId: execution_id, status: execution.status, checkpoint: 'hello' });
   }

   main().catch(error => {
     console.error('SDK smoke failed', error.name, error.status ?? '');
     process.exitCode = 1;
   });
   ```

## 5. Diagnose a controlled failure, restart and stop

With `HTTP_ALLOWED_ORIGINS` empty, import the bundled `examples/starters/run-health.yaml` and run it manually. The policy refuses its placeholder destination before any network call. Find the failed `health` checkpoint and the dependent `checkpoint` step that could not run. Record how you found the reason, what the execution panel showed and whether the summary helped. Leave the allowlist empty.

Once both workflows are terminal, run `node --env-file="absolute/path/to/runtime.env" scripts/manage-local.js restart`. Confirm readiness and five roles again. Sign in and confirm the existing execution details and checkpoints remain visible. Revoke the test key from Settings, then run `node --env-file="absolute/path/to/runtime.env" scripts/manage-local.js stop` and confirm `status` reports `stopped_or_unmanaged` and readiness no longer responds.

If dependency preflight fails, check the PostgreSQL role, database and port and the Redis service, port and password without printing configuration values. If dependency preflight passes but full preflight fails, run migration status and check that the grants were applied to the same isolated database. The API, worker health, scheduler health and supervisor need free loopback ports 3001, 4001, 4002 and 4301 respectively. On an isolated host using alternative ports, set `PORT`, `WORKER_HEALTH_PORT`, `SCHEDULER_HEALTH_PORT` and `ORQESTRA_LOCAL_CONTROL_PORT`, use the correct browser URL and set `ORQESTRA_API_ORIGIN` in the SDK environment file.

## Feedback to return privately

Record date, OS/version, Node/PostgreSQL/Redis versions, prior prerequisite setup, archive SHA-256 and elapsed minutes to first successful run and to completion.

| Check | Pass, fail or skipped | Minutes, error summary or documentation gap |
| --- | --- | --- |
| Archive verification and dependency installation | | |
| Private configuration, migration, grants and preflight | | |
| Authorized registration, signup closed and five roles started | | |
| Workflow import, first execution and checkpoint inspected | | |
| Scoped key and SDK trigger, same execution on replay | | |
| Controlled failure diagnosed | | |
| Restart, preserved evidence, key revocation and clean stop | | |

Record the first confusing instruction, any undocumented step and any help you received. Include only redacted errors and synthetic IDs. Send your filled checklist to Venkat through the channel used to receive the bundle. Automated evidence is recorded separately. [rc.13 qualification](https://github.com/venkat-2006/Orqestra/blob/6f4655c/QUALIFICATION.md)
