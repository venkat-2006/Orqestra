# Orqestra operations and controlled deployment runbook

This runbook records the completed Phase 7.3 cutover and describes how to operate the recovered Windows environment. Future schema changes and restarts of running services require separate approval.

## Phase 7.3.7B deployment result

- Release `a4a925e` was deployed after the legacy worker drained and all legacy application processes stopped. The API, worker, outbox dispatcher and reconciler, DLQ consumer, and scheduler are running. The original API port `3001` is open for local manual execution. The worker and scheduler health ports are `4001` and `4002`. The scheduler process has `SCHEDULER_ENABLED=false`.
- Both private backup hashes matched at cutover. The PostgreSQL archive restored in a disposable cluster with matching original-column digests before and after the five trial migrations. The Redis RDB restored into an isolated socket-only instance with the same retained job identities and scores. Private artifacts contain archive locations, original role and ACL evidence, and exact data digests.
- Migrations `0001`–`0005` applied to the recovered database. All five ledger checksums, six reliability indexes, and the required constraints were verified. Reapplying reported no pending migrations. Original record counts and digests remained unchanged, including 184 historical queued rows. No originals were backfilled into managed execution. All 1,075 retained Redis jobs matched their prior identities, scores and job digests.
- The controlled live smoke test verified authentication, cross-user rejection, invalid-DAG rejection, a persisted workflow snapshot and outbox intent, deterministic publication, three durable checkpoints, and a successful terminal outcome. Two parallel log steps finished before their dependent log step. After reconciliation there was one execution and one acknowledged outbox intent. The two fixture identities and the log-only workflow, execution and three steps were kept as evidence. No live infrastructure failure was injected. DLQ failure and receipt handling passed in isolation.
- Both workers now recheck shutdown after BullMQ returns from an in-flight stalled-job check. This prevents the checker from arming a timer after worker close. The 12-second application shutdown assertion remains in place. Ten targeted shutdown runs, three consecutive full integration runs of 18 tests each, and 13 unit tests passed. The Windows disposable PostgreSQL checkpoint took as long as 22.5 seconds in the full runs. Fixture cleanup requires confirmed exit and PID-file removal within a 30-second bound. The first two passing runs completed under the previous 15-second bound.
- The three existing cron definitions run once per minute each and currently use log actions. Their combined configured cadence is 4,320 executions per day. The managed scheduler takes one overdue occurrence per due workflow and advances to the next future slot. Polling remains paused pending separate approval.

## Phase 7.3.8 historical execution inventory

The read-only review matched the 184 queued records to the pre-cutover historical set by identity and digest. They all reference one workflow. All 184 lack step records, managed snapshots and claims, outbox intents, and failure records. None matches a job in the retained Redis execution evidence. The workflow's current definition contains only log actions. Its current definition cannot establish the inputs or action outcomes of historical runs, and the missing records cannot prove that nothing ran.

Keep the original rows and archived evidence available for review. An operator can preserve the records indefinitely, separately approve a documented terminal disposition with an audit trail, or authorize a fresh managed execution using reviewed inputs and a verified workflow revision. Treat any external effect with an unknown outcome as requiring operator or upstream evidence before ordering another action. A newly authorized run should receive a new execution identity and keep a reference to the historical investigation. Never synthesize missing snapshots or enqueue legacy IDs as part of reconciliation. The private inventory records the exact IDs. No historical disposition or replay was performed.

## Windows recovery environment

| Component | Rehearsal baseline |
|---|---|
| Windows application runtime | Node.js 24.2.0 and npm 11.3.0 |
| Native PostgreSQL | Windows service `postgresql-x64-16`. Server, `pg_dump`, and `pg_restore` version 16.11. The recovered schema is `public`. The rehearsal source had no migration ledger. |
| Schema | `users`, `workflows`, `executions`, and `execution_steps`. Each has its primary-key index. Users have a unique email index. Foreign keys connect workflow owner, execution owner and workflow, and execution step to execution. All observed foreign keys use cascading deletes. |
| Redis | Ubuntu WSL, version 7.0.15, Windows loopback port 6380. Protected mode, loopback bind, AOF enabled with `everysec`, RDB snapshots configured, `noeviction`, and healthy AOF and RDB status at inspection. |
| Original applications | API, worker, and scheduler ran as separate Node.js processes from the package directory. Verify current PIDs, entry points, and nonterminal records before cutover. |
| Configuration names | API requires `PORT`, `DATABASE_URL`, and `JWT_SECRET`. Worker, scheduler, dispatcher and DLQ consumer require `DATABASE_URL`. Migrations take a separately supplied `MIGRATION_DATABASE_URL`. Optional application settings are in `.env.example`. |

The original Redis is local and accessible to processes on the laptop. Preserve loopback binding and review access before exposing any endpoint. A hidden WSL keepalive keeps the existing Redis service reachable between Windows commands. It does not configure automatic startup after a reboot. The legacy application processes have exited.

## Phase 7.4 API idempotency rollout

Release `e5c65c8` is deployed. Cutover verification matched the restored PostgreSQL data and migration ledger, reloaded the Redis snapshot with all 1,076 pre-cutover jobs, and verified both archive checksums. Migration `0006` added two uniqueness constraints with an empty receipt table and no changes to original row digests. A repeat apply was a no-op. Fifteen unit tests and nineteen full integration tests passed. The additional disposable restore rehearsal passed on the fresh cutover archive.

The live log-only smoke recorded one new user, workflow, execution, checkpoint, outbox intent, receipt, and completed Redis job. Concurrent keyed requests and a replay after completion returned the same accepted execution. Reuse on a different workflow path returned `409`. All original rows, including the 184 historical queued executions, and all original Redis job digests matched after the smoke. The API reopened at `127.0.0.1:3001`, all five application processes were verified, and the scheduler continues with polling disabled. Exact IDs and archive details are in the private cutover evidence.

Migration `0006_api_idempotency.sql` adds a PostgreSQL acceptance receipt table with no backfill. Quiesce intake and drain jobs before taking fresh PostgreSQL and Redis backups. Verify the archives in disposable services before migrating the recovered database. Start the matched API and workers with scheduler polling explicitly disabled. Send concurrent log-only triggers with one key and confirm that they return the same execution ID, create one receipt and one published outbox intent, and retain a matching successful checkpoint. Try the same key on a different workflow path and confirm `409`. Check original full-row digests and retained queue evidence before reopening normal intake. [API usage](README.md#idempotent-manual-execution)

Accepted receipts do not expire and can outlive execution details. Keep the receipt table in backups and recovery evidence. A restore that omits accepted receipts can re-admit old requests, so keep intake closed until the missing write interval has been reconciled. Older API binaries ignore the header. If rolling back API code after clients have sent keys, keep trigger intake closed until a compatible release is ready. Measure receipt growth and plan capacity before considering any change to retention.

## Phase 7.5 API rate limiting

Release `87e4815` is live on port `3001`. The interrupted maintenance window resumed after the PostgreSQL archive restored in a disposable cluster with exact row and receipt digests. Both archive hashes matched and the Redis restore matched all 1,077 pre-cutover jobs. The isolated live admission check returned `429` with `Retry-After` for a new key and accepted replay of the original receipt. One log-only execution completed. All 184 historical rows and all original retained jobs matched, the six existing migrations remained unchanged, and cron polling stayed disabled.

All API instances share Redis counters under `orqestra:api-rate:v1:<REDIS_PREFIX>:`. Keep the same Redis endpoint, namespace, JWT signing key, and rate settings on all equivalent instances. The login account bucket uses an HMAC of the trimmed, NFKC-normalized and lowercased email. It applies before account lookup regardless of existence, and Redis stores no raw login address. Existing signup conflict semantics remain in place. The counters are fixed windows. An expiring Redis key exists for each active scope, so monitor peak key cardinality and memory on the shared instance. Keep the configured `noeviction` policy for workflow evidence.

The API uses only the connected socket address because Fastify starts with `trustProxy: false`. For a future reverse proxy, first restrict direct API access to trusted proxy IPs or CIDRs, configure Fastify with those explicit addresses, and have the edge strip and replace forwarded headers. Verify the observed client IP and test direct and chained requests before enabling that configuration. Avoid trusting arbitrary hops or every sender. [Fastify proxy trust configuration](https://fastify.dev/docs/latest/Reference/Server/#trustproxy)

A Redis failure produces `503` on Redis-limited routes. There is no API fail-open path or per-instance replacement for distributed limits. `/health` uses an independent, bounded local bucket and reports Redis availability separately from API liveness. Worker, scheduler, dispatcher and DLQ processes own their usual Redis connections and never use API quota counters. A new-execution admission is checked before PostgreSQL commits. A Redis operation that succeeded with an ambiguous response, or an admission followed by a commit failure, can leave a slot unavailable until its window expires. Existing receipt replays never touch that counter.

No schema migration is required. Drain existing execution work after pausing intake, capture the full PostgreSQL rows including idempotency receipts, and preserve the retained Redis jobs. The API is the only process that needs to restart. A controlled verification API can use a temporary `REDIS_PREFIX` and `API_RATE_TRIGGER_ADMISSION_MAX=1` on a private loopback port. In this process the prefix scopes only its API counters. Keep all background services on the existing BullMQ prefix. Accept one harmless keyed log-only run, confirm a new key receives `429`, and confirm replay of the accepted key returns the same execution ID. Check that receipt, execution, outbox and queue counts changed only for the smoke run before reopening the normal API with production defaults. [Policies and headers](README.md#api-rate-limits)

## Phase 7.6 monitoring and recovery

Release `026d427` was verified with 19 unit tests and 21 isolated integration tests. The controlled restart required no schema changes. Fresh PostgreSQL and Redis backup checksums matched, and each archive was restored in isolation before startup. Post-cutover checks confirmed the six migration checksums, all original row digests and idempotency receipts, the 184 unchanged historical executions, and preservation of all 1,078 pre-cutover Redis workflow jobs. One completed log-only smoke brought the retained total to 1,079. The live checks exercised idempotent acceptance, key conflicts, admission throttling, readiness, bearer authorization, metrics and a reconciliation request that left the completed smoke unchanged. All five application processes were verified and the scheduler reported paused.

`/live` reports API liveness. `/ready` checks PostgreSQL and Redis and returns `503` if either is unavailable. The existing worker and scheduler HTTP checks remain liveness probes. `/ops/status` combines independent SQL aggregates, Redis queue counts, and service heartbeat state. A missing source is represented as `null`. Heartbeats publish every five seconds under `orqestra:ops:v1:<REDIS_PREFIX>:`. They are stale after 20 seconds and expire after two minutes. The bounded scan reports whether its result is partial. Dispatcher and reconciler readiness follow completed passes. The paused scheduler reports `paused` and runs no poll.

Load the separate operator capability from protected configuration into the API process. Generate it as 32 random bytes encoded as lowercase hex. Use an access-restricted local file or a secret manager. Keep `OPS_RECOVERY_ENABLED=false` for read-only operation or set it explicitly when the reconciliation capability is needed. The local Phase 7.6 deployment enables reconciliation and keeps the operator capability in the protected deployment directory. Supply `$protectedOperatorFile` as the path to that file before running these commands in a private shell.

```powershell
$env:OPS_TOKEN = [IO.File]::ReadAllText($protectedOperatorFile).Trim()
$operatorHeaders = @{ Authorization = "Bearer $env:OPS_TOKEN" }
Invoke-RestMethod http://127.0.0.1:3001/ops/status -Headers $operatorHeaders
Invoke-RestMethod http://127.0.0.1:3001/ops/executions -Headers $operatorHeaders
Invoke-RestMethod http://127.0.0.1:3001/ops/executions/42 -Headers $operatorHeaders
```

Scrape `/ops/metrics` using the same authorization. HTTP counts and latency histograms are per API process and reset on restart. Execution and outbox metrics come from PostgreSQL, with terminal rates, duration averages and p95 measured over the last hour. Queue depths and failed counts reflect retained Redis structures. Redis stalled candidates are provisional. The sum of stalls observed by fresh worker instances can decrease after a restart. Shared PostgreSQL and Redis series describe the same backing stores across API instances. Avoid summing those duplicate store metrics. Diagnostic snapshots are cached for three seconds and reads take bounded pages. Monitor Redis memory and PostgreSQL I/O before increasing scrape frequency.

For an incident, check readiness and heartbeat age, then list unresolved managed executions and inspect one execution's checkpoint summaries, worker lease, outbox state, queue evidence and durable failure notice. A missing or contradictory queue record or an interrupted external action calls for operator review. Preserve available Redis and PostgreSQL evidence and correlate the request ID with the API and service logs. For a confirmed infrastructure exhaustion, processor-budget failure or terminal stall, an authorized `POST /ops/executions/{id}/reconcile` can apply the existing reconciliation policy to one managed execution. It rechecks the failure twice and checks leases, revision and external action evidence inside the transaction. The only writes are terminal evidence and the existing DLQ intent. `review_required` and `unchanged` leave the record as it was, and a concurrent lock conflict can return `409`. Operator reconciliation never requeues an execution. It cannot act on unmanaged history. Keep request and outcome audit logs in protected storage.

Use `retained_bytes` to inventory execution, checkpoint, outbox, DLQ, and API receipt storage without deleting data. Inventory retained Redis jobs using the queue counts and inspect Redis `INFO memory` for capacity. Track growth over time and keep backup sizes and restore duration with the inventory. Preserve idempotency receipts indefinitely under the current contract. Any future deletion of terminal history or queue evidence needs a separately reviewed retention policy, a verified backup, and evidence that in-flight reconciliation and replay decisions are unaffected. Unresolved executions, runs with uncertain external effects, and historical unmanaged records need an explicit disposition decision.

## Phase 8 developer interfaces

Build with Node.js 22.13 or newer from the package directory using `npm.cmd ci` and `npm.cmd run web:build`. Enable `DASHBOARD_ENABLED=true` in the API process and open `http://127.0.0.1:3001/dashboard/`. The dashboard uses the API origin, with the same maintenance hold and access boundary. Keep `SCHEDULER_ENABLED=false` in the scheduler process. Operator diagnostics use the same protected capability as before.

Phase 8 needs no migration. Use the controlled drain, protected backups and isolated restore gates below before restarting the matched API and background services. Verify a log-only run through the dashboard and use the CLI with the same receipt key to confirm a replay returns the original execution. Verify execution and checkpoint results, bound the smoke to a new test workflow and account for the exact added records and retained job. Confirm unchanged row and queue evidence before reopening the usual port.

Release `da30fa2` passed 24 unit tests, 22 isolated backend integration tests, a Chromium end-to-end test, the production build, lint and secret scans. Both cutover backups passed checksum and isolated restore checks. The live dashboard accepted one new log-only run, saved two successful checkpoints and displayed the result. The CLI verified the execution and returned the same execution ID after retrying its original receipt key. The original row and job fingerprints matched after the smoke, including all 184 historical unmanaged executions, existing idempotency receipts and all 1,079 prior workflow jobs. The retained workflow total became 1,080. All five application processes were healthy and the scheduler reported paused. The dashboard and OpenAPI document are served on the usual API port.

## Phase 9 release and supervised startup

Use the archive checksum and installation commands in [INSTALL.md](INSTALL.md). The archived release includes the dashboard and CLI and uses the runtime shrinkwrap on both Windows and Linux. Install a maintained Node.js LTS release that satisfies the package requirement. On Ubuntu 24.04 install PostgreSQL 16 and Redis with `sudo apt-get install postgresql-16 redis-server`. Check the native processes with `pg_isready` and `redis-cli PING` using the configured authenticated connection. On a fresh Windows setup use the native PostgreSQL installer and the Redis package in WSL Ubuntu. Existing installations use the service checks below. Keep the services on their own persistent volumes.

The Linux template expects the approved release at `/opt/orqestra/current` and the private runtime environment in `/etc/orqestra/service.env`. Install the [systemd unit](deploy/orqestra@.service) in `/etc/systemd/system`, reload the unit definitions with `systemctl daemon-reload`, and start `orqestra@api`, `orqestra@worker`, `orqestra@dispatcher`, `orqestra@dlq`, and `orqestra@scheduler` within the maintenance hold. Enable units after verification if boot startup is intended. On Windows, use `node scripts/service.js <role>` in a dedicated foreground console for each role or an equivalent cooperative supervisor. Run `npm run preflight` before opening intake. Stop the API and scheduler first, drain the remaining services, then stop worker, dispatcher and DLQ. [Production configuration, privileges, proxy and recovery](PRODUCTION.md)

For every release, link the commit's actual CI run, verify the published candidate artifact checksum, and record the isolated smoke result. Keep publication approval separate from preparing artifacts. [Release notices](RELEASE_NOTICES.md)

### Verified 1.0.0-rc.1 cutover

Linux GitHub Actions passed on `707a645` after isolating the test PostgreSQL listener from the system socket directory, keeping heartbeat polling within the existing rate limit, and making the disposable worker-crash fixture bypass graceful shutdown. The changes after `df67fa6` affect test execution only. CI passed 25 unit tests, 22 integration tests, the Chromium dashboard smoke, the clean-install test with least-privilege PostgreSQL, lint, 121 JavaScript syntax checks, the registry audit and secret scanning. It rebuilt the candidate byte-for-byte and uploaded the verified artifact. [Successful run and artifact](https://github.com/venkat-2006/Orqestra/actions/runs/52489354026)

| Archive | SHA-256 of the tarball |
|---|---|
| Local Windows build in `Orqestra/dist/release/` | `f14db080e8a19a5b146d84478813bdbb276229f5ddc66de0af156b8c0ef4bb81` |
| Linux CI build in `orqestra-release-candidate` | `358478e2f3859a24e074b8d7012b692ab4f7817aabee2621c788e58d4620b5bc` |

Use the checksum manifest paired with each archive. The local running files matched all 107 packaged files. Fresh PostgreSQL and Redis archives passed checksums and isolated restores before startup. The PostgreSQL restore matched all original row fingerprints and six migration checksums. The Redis restore matched 1,080 retained jobs, scores and execution references. No migration was applied to the original database.

The dashboard completed log-only execution `4624` with two saved checkpoints. The installed CLI inspected it and repeated its acceptance using the same idempotency receipt. Exact post-smoke fingerprints confirmed that the original rows, receipts, queue evidence and all 184 historical unmanaged executions were preserved. The smoke added one completed Redis job for a retained total of 1,081. The API, worker, dispatcher, DLQ consumer and scheduler were running. The scheduler reported paused, and the API and two service health listeners were bound to IPv4 loopback. Readiness, dashboard, OpenAPI and protected operator metrics passed on the installed release.

### Verified 1.0.0-rc.2 cutover

The post-roadmap redesign at `950a13c` passed Linux CI and is deployed locally. The Linux job ran unit and backend integration tests, Chromium browser checks, a clean installation with least-privilege PostgreSQL, lint, type and syntax checks, a dependency audit, secret scans, and repeatable packaging. [Successful run and candidate artifact](https://github.com/venkat-2006/Orqestra/actions/runs/52498085490)

The Windows build produced identical archives on two consecutive runs. `Orqestra/dist/release/orqestra-1.0.0-rc.2.tgz` has SHA-256 `1e886b7d48ee67793c0686304611517befc730bf2817dcbf29dff22d48ce8759`. Use the checksum manifest distributed with each platform build.

Both fresh backups passed checksum checks and isolated restores. PostgreSQL matched the six migration checksums and all original row fingerprints, including workflows, checkpoints, idempotency receipts and all 184 historical unmanaged executions. In Redis, the restored snapshot matched 1,081 job identities, states, scores and execution references. The frozen source matched the restored backup before startup. The original database required no migration.

The isolated verification listener accepted one log-only dashboard execution (`4625`) and produced two successful checkpoints. The installed CLI replayed its idempotency key and received the same execution ID. The post-smoke comparison matched all original rows and retained job fingerprints. The run added one completed Redis job for a total of 1,082. The API reopened at `127.0.0.1:3001`, the worker, dispatcher, DLQ consumer and scheduler passed process checks, and operator metrics confirmed scheduler polling was paused. The live Chromium pass verified the public site, interactive simulation, templates and docs.

The public product site is at `/`, with the playground at `/playground/`, templates at `/templates/`, docs at `/docs/`, and the signed-in workspace at `/dashboard/`. Continue to bind the application to loopback. The public pages and simulation use browser fixtures for demonstrations. Health and operator endpoints retain their existing access controls.

### Verified 1.0.0-rc.3 cutover

The post-roadmap product quality release at `4d8e970` passed 30 unit tests, 22 isolated backend integration tests, Chromium browser checks and clean-install verification with least-privilege PostgreSQL in Linux CI. The checksum-verified Windows archive has SHA-256 `32738bb69340c88aded9d8d68f90533c322c66892beda5d7993c7d3867515c17`. Two packaging runs on the local build produced the same archive. [Successful CI and artifact](https://github.com/venkat-2006/Orqestra/actions/runs/52565754992)

Fresh PostgreSQL and Redis backups passed checksum checks and isolated restores. The frozen sources matched all original rows, checkpoints, receipts and six migration checksums. Redis restore matched 1,082 retained jobs by state, score and execution reference. No migration was required, and all 184 historical unmanaged executions were preserved.

The private verification listener completed one log-only DAG for execution `4626`. It saved two checkpoints, and the installed CLI obtained the same execution ID when reusing the receipt key. The post-smoke check verified that all original rows and retained job fingerprints matched. The smoke added one completed Redis job for a total of 1,083.

The API, worker, dispatcher, DLQ consumer and scheduler are healthy, and cron polling remains paused. The API is bound to `127.0.0.1:3001`. The site is at `/`, the workspace at `/dashboard/`, and the same-origin Scalar reference at `/docs/api/`. The machine-readable contract remains at `/openapi.json`. The public demos use browser fixtures.

### Verified 1.0.0-rc.6 cutover

Candidate `ef1e57a` passed 36 unit tests, 22 backend integration tests, Chromium, Firefox and WebKit, a clean least-privilege installation, secret and dependency scans, and reproducible packaging. A WebKit page error on the first attempt did not recur on the unchanged candidate or in a separate Windows WebKit run. Two local archive builds produced SHA-256 `0108d237fe8172ef4e071da3022a4b63b38322b9066b711c39e16ae83c6ee590`. [Verified CI and public deployment](https://github.com/venkat-2006/Orqestra/actions/runs/52679263285)

Fresh authenticated PostgreSQL and Redis backups matched their checksums and were restored in separate instances. The frozen state matched the full original row digests, six migration entries, 184 historical unmanaged executions and 1,085 retained Redis jobs. Preflight reported no pending migrations. The existing PostgreSQL and Redis configurations stayed in service.

The private verification listener accepted one log-only run, `4629`, which recorded two successful checkpoints. The CLI returned `4629` again with its existing idempotency key. Original database contents, receipts and retained job fingerprints matched after the test. The new completed job brought the total to 1,086. The temporary listener exited before the API reopened on `127.0.0.1:3001`. All five roles were healthy with cron paused and signup disabled. The protected maintenance directory retains the archives, isolated restore proofs and rc.5 rollback launcher.

GitHub Pages serves the public documentation and browser-only examples over HTTPS. The Pages artifact has no authenticated dashboard, live Fastify API, persistent workers or backing databases. The recovered installation remains private. [Public website](https://venkat-2006.github.io/Orqestra/) · [Hosting boundaries](HOSTING.md)

### 1.0.0-rc.10 cutover requirements

Apply only migrations 0012 and 0013 after exact CI, fresh authenticated backups, isolated restores and frozen evidence checks. Grant SELECT and INSERT on OAuth identities, SELECT, INSERT, UPDATE and DELETE on browser sessions, SELECT, INSERT and UPDATE on webhook diagnostics, and USAGE on its sequence. The runtime role does not own any new relation. Verify old migrations, original rows, receipts, 184 historical unmanaged executions and all retained Redis jobs before and after applying.

Leave OAuth, signup, webhook ingress and cron disabled on the recovered installation. Preserve its current master key and encryption compatibility. Test re-encryption and provider linking in isolated services. Verify one private log-only execution, checkpoint, matching replay identity and five healthy loopback processes. [OAuth configuration](OAUTH.md) · [Master-key rotation](SECURITY.md#master-key-rotation-in-rc10)

### Verified 1.0.0-rc.10 cutover

Candidate `5edeede` passed GitHub Actions with Chromium, Firefox and Linux WebKit. The earlier WebKit runs exposed a resize observer loop during workflow editing. The scoped React Flow adapter moves layout updates outside browser observer delivery. The test still treats browser errors as failures. Two native packages reproduced SHA-256 `6a4aeb0c2aa7f9f7a2debd6c504909b2ddad8b2d076aa8b4dab2218ec316529b`. [Candidate CI](https://github.com/venkat-2006/Orqestra/actions/runs/52827021613)

Fresh authenticated PostgreSQL and Redis backups passed isolated restores. The migration role applied 0012 and 0013. The exact runtime grants and all thirteen migration checksums passed. All original row digests, checkpoints, receipts, 184 historical unmanaged executions and 1,089 retained Redis jobs matched. No vault master key changed. The private log-only run persisted one successful checkpoint. Reusing the same request returned execution 4633, and revoking its temporary API key stopped further access. The run added one retained job.

All five application processes run on loopback. OAuth, signup and webhook ingress remain disabled. Cron stays paused. The Vercel Hobby alias serves the rc.10 frontend with GitHub Pages retained as fallback. No recovered data was uploaded. [Public site](https://orqestra-engine.vercel.app/)

### 1.0.0-rc.9 cutover requirements

Freeze intake and cron, drain managed work, and verify the exact rc.9 commit and archive checksum. Capture authenticated PostgreSQL and Redis backups and rehearse their restores on isolated instances. Apply migrations 0009–0011 under the migration role. Confirm original execution-source values remain null, and compare the original records, checkpoints, receipts, quota entries and retained Redis job fields and scores.

Grant the runtime role SELECT, INSERT and UPDATE on the developer API key, webhook and credential tables. Leave those tables owned by the migration role. Keep the optional master key in a protected service environment shared by the API and worker. Keep webhook ingress and signup off, leave cron paused, and verify one private log-only workflow and its replay before reopening the normal loopback API listener. If rolling back the application, leave the additive migration in place and preserve any accepted branch or credential snapshots until a compatible worker can process them.

### Verified 1.0.0-rc.9 cutover

Candidate `a17e534` passed GitHub Actions, including the three browser engines and the clean least-privilege package install. Two native builds reproduced archive SHA-256 `3a55db1713a02c1f4316923387fd68f2e41f221e3094837cc8bc34cb6050f14c`. [Candidate CI](https://github.com/venkat-2006/Orqestra/actions/runs/52773901523)

Fresh authenticated PostgreSQL and Redis backups passed checksum and isolated restore checks. Migrations 0009–0011 added the developer API key, webhook and credential tables and a nullable execution source. The runtime received only SELECT, INSERT and UPDATE on the three new tables. All original row digests and 184 historical unmanaged executions matched. The Redis restore reproduced the states, scores and field digests of all 1,088 original retained jobs.

The private log-only run recorded a successful checkpoint for execution 4632. Repeating the request with the original idempotency key returned 4632, and revocation blocked the smoke API key. The test added one completed job. All five processes resumed on loopback with signup and webhook ingress disabled and cron paused. The public Vercel project serves the static site and browser-only playground at its existing address. GitHub Pages remains the fallback. [Public site](https://orqestra-engine.vercel.app/)

### Verified 1.0.0-rc.8 cutover

Candidate `923e23f` passed GitHub Actions and reproduced the archive SHA-256 `afa463443416f5854b47bc34629e2b4a60943eb4532947e51277b3e2fd4a0ef9` in two native builds. Fresh authenticated backups passed isolated PostgreSQL and Redis restores. The migration role applied only `0008_execution_daily_quota.sql`. The runtime role received SELECT, INSERT and UPDATE on the quota table. [Candidate CI](https://github.com/venkat-2006/Orqestra/actions/runs/52766439381)

The private log-only smoke created one successful checkpoint, returned the same execution identity on replay, denied a fresh execution above the one-per-owner test quota and rejected access from a second owner. The frozen row digests, 184 historical unmanaged executions and 1,087 original Redis jobs matched. The smoke added one completed job. The regular deployment retains the opt-in quota default, disables signup, keeps cron paused and runs all five application processes on loopback.

Private hosted staging requires a positive quota and disables outbound HTTP and operator recovery alongside registration and cron. Supply a dedicated synthetic database and Redis instance. [Staging requirements](HOSTED_STAGING.md)

### 1.0.0-rc.7 cutover requirements

Rehearse migration `0007_workflow_revision_history.sql` against a fresh backup in isolation. Verify one labeled baseline per existing workflow and a null revision number on all previous executions. Compare original row projections, migration checksums and queue fingerprints before and after cutover. While intake is frozen, apply only pending migration 0007 with the separate migration role. Grant the existing runtime role only SELECT and INSERT on `public.workflow_revisions`. A separate role must own the table.

After startup, verify all five roles and keep listeners on loopback, signup disabled and cron paused. Use one private log-only workflow to verify a newly recorded revision, its execution association, successful checkpoints and CLI idempotent replay. If the old runtime must be brought back, keep workflow writes frozen until a forward fix or a reviewed recovery has restored the revision guarantee. Leave the additive migration and its evidence in place.

### Verified 1.0.0-rc.7 cutover

The deployment candidate at `e4e2ef3` passed the full GitHub Actions run, including Chromium, Firefox, WebKit, the packaged least-privilege install and reproducible packaging. The final rc.7 archive incorporates the closeout WebKit containment fix and reproduced SHA-256 `1034680f31da38a85b5bd0e55a56df1ae1c1be97174bc5618dc1ac7b307202a4` across two native builds. [Deployment candidate CI](https://github.com/venkat-2006/Orqestra/actions/runs/52720123333)

Fresh PostgreSQL and Redis backups passed checksum and isolated restore checks. Migration 0007 added 29 accurately labeled workflow baselines. All original row digests and 184 unmanaged executions matched before and after migration. The runtime received SELECT and INSERT on the new history table. No original execution was assigned an inferred revision. PostgreSQL SCRAM authentication and Redis authentication remained in place.

The private log-only execution `4630` wrote two successful checkpoints and returned the same identity on CLI replay. The original history, idempotency receipts and all 1,086 pre-existing Redis jobs matched. The smoke added one completed job. HTTP signup stayed disabled and the disposable account was provisioned by the existing account service. The temporary API exited and all five normal roles were verified on loopback. Cron remains paused.

Ubuntu WSL stopped between foreground sessions and temporarily removed the Windows localhost route to Redis. A hidden foreground WSL session now keeps the existing Redis service reachable without changing authentication, binds or persistence. On native startup after a host reboot, confirm Ubuntu is active and run application preflight before restarting the roles. [Public Vercel site](https://orqestra-engine.vercel.app/)

### 1.0.0-rc.5 cutover requirements

The candidate uses existing tables and the immutable JSONB execution snapshot. Preflight should report no pending migrations. Capture fresh PostgreSQL and Redis backups, verify their checksums and isolated restores, and compare the frozen original database digests, six migration entries, historical unmanaged executions and actual retained Redis job evidence. Keep cron polling paused and verify all five loopback services and their heartbeats during the log-only smoke.

Before enabling intake, confirm that all workers run the candidate. An earlier worker does not know the `workflow-inputs` action. If parameterized executions were accepted after cutover, freeze intake and preserve their snapshots, receipts, checkpoints and queue evidence before deciding on rollback. Use a forward fix if reverting would leave an accepted workflow unsupported. Do not use live parameterized workflows for release smoke. Verify the feature in the isolated browser and checkpoint suites.

### Verified 1.0.0-rc.5 cutover

Candidate `90aeee0` passed 36 unit tests, 22 isolated backend integration tests, Chromium, Firefox and WebKit, clean installation with least-privilege PostgreSQL, and repeatable packaging. The Windows archive was built twice with SHA-256 `3774510537576d227a32bda2a39d0c7b4e055bf4bb53ee05077d9e3808dc41b9`. [Successful CI and candidate artifact](https://github.com/venkat-2006/Orqestra/actions/runs/52621571685)

All four native PostgreSQL databases and Redis were backed up. Checksums and isolated restores reproduced the original Orqestra rows and all 1,084 retained Redis jobs. Host maintenance changed PostgreSQL to loopback SCRAM and enabled persistent Redis authentication. Both services restarted successfully and rejected invalid or missing credentials. The dedicated Orqestra runtime role passed preflight. The separately held administrative credentials passed migration status and a fresh backup. All six migrations were already present.

The verification API ran one log-only execution, `4628`. Snapshot checks found two successful checkpoints and one outbox publication. The installed CLI returned `4628` when reusing the original idempotency key. All original row and job fingerprints matched after the smoke, including all 184 historical unmanaged executions, previous idempotency receipts and six migration ledger entries. The retained Redis total became 1,085.

The API, worker, dispatcher, DLQ consumer and scheduler run the reviewed archive. Normal intake is on `127.0.0.1:3001`, self-registration is disabled, health listeners stay on IPv4 loopback, and cron polling is paused. The temporary verification API exited before reopening intake. Live Chromium verified the landing page, playground, templates, docs and Scalar on the normal listener. The landing page passed the automated axe checks.

Use the protected application environment file with `node --env-file=<application-env> scripts/service.js <role>` for the `api`, `worker`, `dispatcher`, `dlq` and `scheduler` roles. Keep the separate migration environment for `node --env-file=<maintenance-env> scripts/migrate.js status` and use the authenticated administrative connection for backups. The ACL-restricted maintenance directory retains the earlier configuration, verified database and Redis backups, and the prior runtime. If rollback becomes necessary, freeze intake and retain evidence for any accepted rc.5 input executions before deciding whether an earlier worker can be used. Rehearse data restores in separate targets. [Host authentication and rollback](SECURITY.md#recovered-host-network-findings)

### Verified 1.0.0-rc.4 cutover

Candidate `cd9cb7f` passed Linux CI, including 31 unit tests, 22 isolated backend tests, Chromium, a clean installation with least-privilege PostgreSQL, packaging, and security checks. Two Windows packaging runs produced the same 251-file archive. The local tarball has SHA-256 `7ee6cbaff82d27002c5703f7c495e87b70c3c95e5cdb042ac3c43bbcfc6328c6`. [Successful CI and artifact](https://github.com/venkat-2006/Orqestra/actions/runs/52613962742)

Before cutover the Ubuntu distribution was stopped. Starting the existing distribution restored its configured Redis service. Fresh PostgreSQL and Redis backups passed checksums and isolated restores, and the restored data matched all original rows, checkpoints, receipts and six migration ledger entries. Redis restore matched 1,083 jobs by identity, state, score and execution reference. All five prior application process IDs were absent at cutover. Their entry points and listeners were checked before starting rc.4. The frozen state matched both backups, and preflight showed zero pending migrations.

The private verification listener completed one log-only execution, `4627`, with two saved checkpoints. The installed CLI obtained the same ID when reusing its receipt key. After the smoke all original row and Redis job fingerprints matched, including the 184 historical unmanaged executions. The smoke added one completed job, bringing the retained total to 1,084.

The API, worker, dispatcher, DLQ consumer and scheduler are healthy. The API and health listeners are bound to IPv4 loopback, and cron polling is paused. Chromium verified the new product site and playground, docs, template exports, Scalar, the version in `/openapi.json`, and dashboard sign-in on the normal API port. The prior rc.3 runtime and fresh backups are available for the recovery procedure below. Before any fallback, establish whether subsequent writes used rc.4-only workflow behavior and retain those records and job evidence.

## Backup, restore and rehearsal

The backup utility expects an existing private destination outside Git. For Windows, create a new local directory, remove inherited access, and grant only the current Windows user and SYSTEM full access. Verify the resulting ACL. Keep the archive offline or in approved private storage. It contains real workflow data and password hashes.

From the package directory, with the original application configuration available only in the process environment or local `.env`:

```powershell
$env:TEST_PG_BIN = 'C:/Program Files/PostgreSQL/16/bin'
node scripts/backup-local.js $protectedDirectory
```

The script uses a read-only repeatable-read transaction and passes its exported snapshot to `pg_dump`. It checks free space, bounds the local rehearsal to 128 MiB source databases, bounds dump and lock wait time, verifies that the archive catalog can be read, and writes a private SHA-256 manifest. It supplies PostgreSQL credentials only to the child through its environment. Record archive locations, hashes, exact counts, and timing in the private recovery record.

Near-term rehearsal command, with the private archive path supplied locally:

```powershell
$env:TEST_PG_BIN = 'C:/Program Files/PostgreSQL/16/bin'
$env:TEST_REDIS_WSL_DISTRO = 'Ubuntu'
$env:ORQESTRA_REHEARSAL_ARCHIVE = $privateArchive
npm.cmd test
npm.cmd run test:integration
```

The harness verifies the checksum, restores into a temporary PostgreSQL cluster with a generated role using `pg_restore --single-transaction --exit-on-error --no-owner --no-privileges`, then verifies counts and SHA-256 digests of the original schema projections. The digest check includes IDs, workflow configuration, execution statuses, timestamps and step outputs without printing values. Migrations 0001–0005 preserve every original row and leave all prior executions unmanaged. The rehearsal validates the checksum ledger, verifies that repeat apply has no pending migrations, and injects a failing migration to confirm both DDL and ledger rollback. Ownership/ACL recreation and cluster-wide roles are outside this disposable restore. After verification the harness disables the restored cron rows **in the copy**. The isolated scheduler runs only new harmless smoke definitions. The backup and manifest remain private.

## Starting and stopping on Windows

Run these only during an approved deployment or an authorized local restart. Start each production process in its own foreground PowerShell console from the `Orqestra/` package directory inside the Git root. Native PostgreSQL and systemd Redis do not require Docker.

```powershell
Get-Service -Name postgresql-x64-16
& 'C:/Program Files/PostgreSQL/16/bin/pg_isready.exe' -h 127.0.0.1 -p 5432
wsl.exe -d Ubuntu --exec systemctl is-active redis-server
wsl.exe -d Ubuntu --exec redis-cli -p 6380 PING
```

After an authorized Windows restart, start PostgreSQL with `Start-Service -Name postgresql-x64-16` if it is stopped. If Redis is inactive, run `wsl.exe -d Ubuntu -u root --exec systemctl start redis-server`. Keep a separate foreground `wsl.exe -d Ubuntu --exec sleep infinity` terminal open if no other WSL workload keeps the distribution up. Confirm `PONG` again from Windows through the application path. Do not start a second Redis with different persistence settings. [WSL systemd behaviour](https://learn.microsoft.com/windows/wsl/systemd)

With `MIGRATION_DATABASE_URL` supplied explicitly, `npm.cmd run migrate:status` is read-only. All application processes must share the same Redis host, port and prefix. Defaults match the existing endpoint and prefix. Never point a rehearsal at the original Redis or PostgreSQL.

Start the API in a maintenance-only window, then worker, DLQ consumer, dispatcher, and scheduler with polling paused. Use these commands in separate consoles:

```powershell
node src/server.js
node src/workers/executionWorker.js
npm.cmd run dlq:consume
npm.cmd run dispatch
$env:SCHEDULER_ENABLED = 'false'
node src/scheduler/schedulerService.js
```

Check API `/health` on `PORT`, worker `/worker-health` on `WORKER_HEALTH_PORT` (default 4001), and scheduler `/scheduler-health` on `SCHEDULER_HEALTH_PORT` (default 4002). These endpoints report liveness. Check PostgreSQL and Redis independently and complete a harmless authenticated workflow to establish readiness. Dispatcher and consumer have no HTTP health route. Check process liveness, outbox publication, and durable receipt evidence in PostgreSQL. Verify DLQ failure-path behaviour in the disposable rehearsal. During live smoke testing, inspect genuine notices if any appear. Injected failures on the live system require a separately agreed fixture.

Use Ctrl+C in each foreground console for graceful stop. Stop scheduling and intake first, drain active workers, then stop worker, dispatcher and DLQ consumer while PostgreSQL and Redis are still reachable. Allow at least 60 seconds as an initial drain budget and extend it while progress is healthy. The existing hidden legacy processes predate the new shutdown handlers. For them, verify the exact PID and entry point and prove there is no active work before using a process stop during the authorized cutover. If work is active or its external outcome is uncertain, stop the cutover and review that run.

## Phase 7.3.7B execution gates

1. **Preflight and window.** Confirm the approved Git SHA and clean tree, unit/integration/scanner results, source database and Redis identity, private disk capacity, schemas, and remote/queue settings. Schedule a 15-minute maintenance window plus any drain time. The rehearsal completed in under a minute on this snapshot. The live recovery objective has not been measured.
2. **Pause intake and cron.** Prevent new manual requests and stop the original scheduler. Do not let timer restarts immediately enqueue overdue cron workflows. Record the last planned cron occurrence per workflow without outputting workflow inputs.
3. **Drain old worker.** Wait for zero active, waiting and delayed workflow jobs. Inventory all nonterminal PostgreSQL records and reconcile the count of historical unmanaged rows separately. Stop the old API, scheduler and worker only after identifying their exact processes. Abort if a live or uncertain run cannot be accounted for.
4. **Preserve evidence.** Keep Redis running on its original persistent volume. Record queue names, state counts, AOF/RDB health, recovery cutoff and database sequence high-water marks. Preserve existing Redis state and failed/completed jobs. If a separate Redis snapshot is required, agree on a consistent Redis-native snapshot before cutover. Never flush Redis or copy an active AOF tree as a backup procedure.
5. **Fresh backup gate.** From the quiesced environment, create a new protected snapshot. Verify its catalog and SHA-256 and restore it into a disposable database. Confirm exact inventory and before/after projected rows. The Phase 7.3.7A archive is a rehearsal artifact, not the live restore point.
6. **Migrate.** Confirm the authorized `MIGRATION_DATABASE_URL` matches the inventoried database. Run `npm.cmd run migrate:status`, then `npm.cmd run migrate` once approved. Validate ledger order and checksums, schema indexes and constraints, counts, and unchanged original unmanaged rows. A failed pending batch rolls back as a transaction. Recheck state after any ambiguous connection failure.
7. **Start the matched release.** Use the startup order above with scheduling paused. Do not mix the old worker with new producers on the same execution queue. Once liveness and dependencies are verified, run a newly created log-only manual smoke workflow in a controlled intake window. Confirm terminal success, step outputs, one snapshot and outbox intent, and matching retained queue evidence.
8. **Release gates.** Confirm dispatcher and consumer are running, no abnormal backlog or retry churn, and historical unmanaged records retain the pre-cutover counts and states. Review which existing schedules should resume and their overdue behaviour before starting the scheduler with `SCHEDULER_ENABLED=true`. Reopen ordinary intake only after the operator signs off. Keep the original archive until the retention decision.

**Stop conditions:** Backup or restore verification fails, unexplained queue/SQL mismatches, an active ambiguous run, migration checksum/schema drift, service readiness failure, smoke execution duplication, or a change to historical unmanaged rows.

**Recovery:** With intake and polling paused, diagnose first. If a migration failed, confirm rollback and the ledger before retrying. The additive schema preserves original tables and row contents, but the old API can expose new columns via broad reads and the old worker cannot honour new managed claim/checkpoint semantics. Do not roll back by checking out an old commit while managed runs or queue jobs exist. If no post-cutover writes occurred, an operator may decide to return to old code after verifying schema and queue compatibility or restore into a separate recovery target. If new data or external effects exist, freeze intake, preserve fresh PostgreSQL and Redis evidence, inventory the delta from the backup, and prefer a forward fix or a reviewed merge into a separate recovery target. Never restore over the original or discard later writes without a separate recovery decision.

## Audit and test coverage

- Authentication rejects untrusted IDs and wrong owners. Workflow and execution reads are owner scoped. Active-workflow deletion takes a lock and checks unfinished rows. Distributed API limits protect IP, user and endpoint admission.
- Manual and cron dispatch share the database transaction and outbox. Cron compares the exact locked occurrence. Keyed manual requests deduplicate at PostgreSQL acceptance. Requests without keys can still create separate manual executions.
- Admission, renewal, checkpoints and terminal writes are fenced. Success is preserved under contradictory Redis evidence. External replay requires the original persisted key, the same contract revision, and a valid replay window. A local lease cannot stop an already in-flight external request.
- The service rehearsal uses actual API, worker, scheduler, dispatcher and consumer processes. It verifies auth and cross-user rejection, manual and concurrent scheduler dispatch, parallel roots plus dependent output, status reads, transport interruptions, real worker termination and checkpoint resume, durable notice receipt, service restart, and preservation of unmanaged rows. It uses harmless local fixture workflows. The HTTP safety tests use synthetic DNS and a loopback fixture without external calls.
- The reliability suite separately verifies duplicate dispatch and terminal delivery, stale fences, step and processor budgets, terminal stalls, uncertainty, missed events, concurrent dispatch/reconciliation, missing notices, duplicate receipts, and migration rollback. The stress case uses 34 managed records, holds a row lock, changes queue evidence mid-observation, and changes PostgreSQL ownership mid-pass.
- The audit found hard-coded Redis addressing blocked the production entry points from using an isolated broker, most entry points did not explicitly drain clients on shutdown, and a contended row could stall pagination. The fixes add Redis connection/prefix configuration, graceful process and connection shutdown, a scheduler pause setting, repeated observation of actionable queue state, and forward progress past expected PostgreSQL contention.
- BullMQ and PostgreSQL remain separate systems. Rechecking Redis evidence and fencing PostgreSQL writes narrows races but cannot create a cross-system atomic snapshot. Reconciliation uses batches of 25 and runs approximately every ten seconds after the prior pass; no production throughput has been measured. A stopped or disconnected dispatcher delays review. Missing queue evidence remains a review case. Keep clocks and the scheduler's timezone consistent across deployments. Historical execution disposition remains Phase 7.3.8.
# rc.11 local service management

For a supervised Windows loopback install, run from the verified extracted package as the same unprivileged account that owns the protected runtime configuration. Use an existing private state directory with an ACL restricted to that account and administrators. Start with `status`, then `dependencies` and `start`. Use an absolute path to the protected environment file.

```powershell
$env:ORQESTRA_LOCAL_STATE_DIR = 'C:/path/to/private/orqestra-state'
node --env-file="C:/path/to/private/runtime.env" scripts/manage-local.js status
node --env-file="C:/path/to/private/runtime.env" scripts/manage-local.js dependencies
node --env-file="C:/path/to/private/runtime.env" scripts/manage-local.js start
node --env-file="C:/path/to/private/runtime.env" scripts/manage-local.js logs
```

Use the same invocation with `stop`, `restart` or `recover`. The supervisor reserves a loopback-only control port (default 4301), compares a run identifier against its protected state, refuses occupied application ports, and checks the migration ledger. It starts consumers before the API and drains intake, scheduler and worker before stopping queue support. A failed role drains the group. Investigate before restarting it. `logs` exports only timestamps, roles and severity. Keep the private raw logs protected and rotate them with the supervisor stopped. The supervisor reports an unmanaged installation as `stopped_or_unmanaged`. To adopt a legacy install, use the existing protected shutdown procedure and verify that all legacy listeners have stopped first.

After a clean reboot, Windows PostgreSQL should already be running through its existing Windows service. With Redis already enabled in the existing WSL distribution, set `ORQESTRA_LOCAL_REDIS_WSL_DISTRO=Ubuntu` and use `recover` to wake that distribution when Redis is unreachable, then run the authenticated preflight. This never creates or reconfigures PostgreSQL or Redis. After an unexpected dependency stop or a persistence/configuration change, check the Redis AOF state and compare original SQL and job evidence before starting consumers. If evidence differs, leave intake paused and investigate. Use `/ready` and the protected `/ops/status` to confirm dependency and role health after recovery.

For optional startup after sign-in, create a Task Scheduler task manually for this same Windows account. Configure one instance, an absolute Node executable and package path, a short sign-in delay and the production profile with all public features disabled. Run a private PowerShell wrapper that sets the state directory and the optional WSL distribution then invokes `recover`. Test it manually while signed in before enabling its trigger. Keep the task unprivileged and leave it off when a maintenance hold is active.

On Linux, retain the existing per-role systemd units. Start PostgreSQL and Redis first, run the authenticated preflight as the runtime identity, then start worker, dispatcher, DLQ consumer and paused scheduler before the API. Use the same evidence gates when recovering persistence and drain intake and active workers before stopping the other roles. [Production runbook](PRODUCTION.md)

## rc.11 migration gates

Migrations 0014 and 0015 add public browser-session management IDs, owner alert preferences, delivery evidence and a partial index for newly failed managed executions. Grant the existing runtime role DELETE on `oauth_identities`, SELECT/INSERT/UPDATE on `execution_alert_preferences` and SELECT/INSERT/UPDATE/DELETE on `execution_alert_deliveries`. Preserve existing table ownership and session grants. Apply only after exact CI, fresh authenticated backups, isolated restores, a matching frozen baseline and approval. For the recovered host keep publishing disabled for OAuth, signup, webhook ingress, alerts and cron. Carry the existing vault key forward unchanged.

## Verified 1.0.0-rc.11 cutover

Candidate `7c21781` passed Chromium, Firefox and Linux WebKit, the isolated test suite, clean least-privilege installation, the dependency audit and two matching package builds. Windows verification passed 48 unit tests and 28 integration tests, including the supervisor restart, owner-scoped session revocation, return of saved alert preferences, bounded delivery and retention. The installed archive SHA-256 is `be6194afb3fbe23598ef1c538fb81449732959321b13edf6f3abd794ae609f1a`. A local Lighthouse sample measured performance 92, accessibility 100, LCP 1.08 seconds, CLS 0.0011 and total blocking time 341 ms. [Candidate CI](https://github.com/venkat-2006/Orqestra/actions/runs/52904238841)

After the Windows reboot, Redis loaded its original authenticated AOF and all 1,090 retained job fingerprints matched. Fresh authenticated PostgreSQL and Redis backups passed checksum and isolated restore checks. The migration role applied 0014 and 0015 and the approved narrow runtime grants. The original rows, checkpoints, receipts, 184 historical unmanaged executions and 1,090 retained jobs matched after migration and after the smoke test. The managed log-only smoke run added a single successful checkpoint, receipt and retained job. Replaying its key returned execution 4634, and the temporary API key was revoked.

All five application roles are healthy. The API, worker and scheduler health endpoints and supervisor control port listen on loopback. OAuth, signup, webhook ingress and alerts remain disabled. Cron stays paused and the vault master key is unchanged. The Vercel Hobby deployment serves the verified rc.11 static site, documentation, playground and OpenAPI artifact. GitHub Pages continues to serve as fallback. No recovered records were uploaded. [Public site](https://orqestra-engine.vercel.app/) · [Vercel deployment](https://vercel.com/venkats-projects-612a8cbc/orqestra-engine/5hwdgK3RdNT1FvBE8hrEvxCR7WNV)
# Verified 1.0.0-rc.12 cutover

Candidate `1caaf81` passed 50 unit tests, the 28-test integration suite, Chromium, Firefox, Linux WebKit, native least-privilege installation and the Linux Compose smoke and restart. The first Compose check timed out waiting for role heartbeats. The corrected probe cadence fits the production health quota and still requires all roles. The verified archive SHA-256 is `6641326aa51bf9cd4dca9bd973a5dae97c1c5fa85860bf94606ce98a3bcfef42`. [Candidate CI](https://github.com/venkat-2006/Orqestra/actions/runs/52938853186)

On Windows, archive checksum verification, extraction, clean runtime dependency installation and authenticated preflight took 32.3 seconds with prerequisites present. The isolated dashboard onboarding journey took 13.7 seconds from service readiness to a successful workflow. Three alternating quiet Lighthouse runs produced median scores of 100 for performance and accessibility, 1.21 seconds LCP, 0.0011 CLS and 0 ms total blocking time for rc.12. The earlier blocking spike did not reproduce with local test contention removed.

The guarded upgrade reused matching authenticated backups with verified isolated restores. There were no live migration or privilege changes. All original PostgreSQL rows, checkpoints, receipts, 184 unmanaged executions and 1,091 Redis jobs matched after startup and after the one private log-only smoke. Replay returned execution 4635. Its temporary developer key was revoked. All five roles are healthy on loopback. OAuth, signup, webhook ingress and alerts remain disabled, cron stays paused, and the vault key is unchanged.

The public Vercel Hobby alias served the matching static artifact, playground, templates, documentation and OpenAPI JSON. GitHub Pages remains the fallback. No recovered data was uploaded. [Public site](https://orqestra-engine.vercel.app/) · [Vercel deployment](https://vercel.com/venkats-projects-612a8cbc/orqestra-engine/9onYQBPqgf7a8QwJBEhD9GSkdULW)

## rc.13 deployment record

The guarded Windows cutover used candidate `5568c9f` and the verified rc.13 archive. Authenticated PostgreSQL and Redis backups passed checksums and independent isolated restores. The application preflight found zero pending migrations. The cutover retained the original migration ledger and grants and compared original row and job fingerprints before drain, after drain, after restart and after smoke. Reinstalling the prior runtime is the application rollback path if needed. Keep the queue held until its preservation evidence matches. [Candidate CI](https://github.com/venkat-2006/Orqestra/actions/runs/52958796874) · [Qualification evidence](QUALIFICATION.md)

All five supervised roles were healthy. The API, worker health, scheduler health and supervisor control ports listened on `127.0.0.1`. OAuth, signup, webhook ingress and alerts remained disabled, cron remained paused and the vault master key was unchanged. Smoke execution `4636` wrote one successful checkpoint. The same idempotency key returned execution `4636`, and the temporary scoped key was revoked. All 184 historical unmanaged executions and the original 1,092 Redis jobs matched, with only the new completed job added.

Vercel Hobby served the verified static fingerprint `0b1bcf2f7a62a84019a40aac23ead97fc6a1a5c62cdb2b40255e2de99c08adca`. The landing page, playground, templates, docs and machine-readable OpenAPI were reachable with the correct canonical host. Private runtime routes were absent and the GitHub Pages fallback remained available. [Public site](https://orqestra-engine.vercel.app/) · [Vercel deployment](https://vercel.com/venkats-projects-612a8cbc/orqestra-engine/HU7ASyXs2zPrAGB3CLK8otccxAxP)
