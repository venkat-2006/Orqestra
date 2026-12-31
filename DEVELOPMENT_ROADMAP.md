# Orqestra development roadmap

Phase 7.3 started at `bc12eba` on branch `phase-7.3`. The CommonJS package lives in `Orqestra/` and now requires Node.js 22.13 or newer. Phase 7.3.6 was published at `ca24e37`, and Phase 7.3.7A was published at `a3bb9f6`. See [OPERATIONS.md](OPERATIONS.md) for deployment verification, startup commands, and historical recovery options.

Phase 7 is complete and deployed. Phase 7.3.8 inventoried 184 historical queued executions, which retain their original identities and states. Phase 7.4 deployed at `e5c65c8` with migration `0006`. Phase 7.5 deployed at `87e4815` after verified backup restoration and live rate-limit and idempotency checks. Phase 7.6 deployed at `026d427` with protected monitoring and bounded recovery. Cron polling remains paused pending separate approval.

Phase 8 is complete and deployed at `da30fa2`. It adds the developer CLI, React dashboard, extensible action registry, portable workflow definitions and OpenAPI onboarding. The dashboard and CLI were verified against one live log-only execution with the same idempotency receipt. [Developer guide](DEVELOPMENT.md) · [Phase 8 deployment record](OPERATIONS.md#phase-8-developer-interfaces)

Phase 9 is complete. Release candidate `1.0.0-rc.1` passed Linux CI at `707a645` and was installed and verified locally. The original roadmap is closed. Public publication awaits license confirmation and owner approval. [Phase 9 deployment record](OPERATIONS.md#phase-9-release-and-supervised-startup) · [Release notices](RELEASE_NOTICES.md)

The repository owner resolved the GitGuardian false positive associated with PR #2. Continue development on `main` using the workflow in [AGENTS.md](AGENTS.md) and the secret-scanning procedure in [SECURITY.md](SECURITY.md).

## Original roadmap completion

| Phase | Completed deliverable | Evidence |
|---|---|---|
| 1 | Fastify foundation, PostgreSQL, user authentication and health | `eeeaf27` |
| 2 | Owner-scoped workflow API and validation | `c701c56` |
| 3 | Execution tracking and registered actions | `6b18784` |
| 4 | Redis-backed BullMQ delivery and background worker | `0783b77` |
| 5 | Cron scheduling and upcoming-run tracking | `ff2a155` |
| 6 | DAG validation, dependency ordering and parallel step lifecycle | `342aae5`, `3c4e7a8` |
| 7 | Reliability hardening, transactional dispatch, checkpoints, DLQ, idempotency, distributed limits, monitoring and recovery | `026d427`, `1d76515` |
| 8 | CLI, dashboard, portability, action extensibility and OpenAPI | `da30fa2`, `dc0b36b` |
| 9 | Native deployment, verified distribution, benchmark and local installation | `df67fa6`, `707a645` |

## Baseline architecture

| Component | Entry point and responsibility |
|---|---|
| API | `src/server.js` registers Fastify authentication, workflow, and execution routes. JWT identifies the owner. PostgreSQL is accessed through the `pg` pool. |
| Execution queue | `src/queue/executionQueue.js` publishes to BullMQ's `workflow-execution` queue. Redis defaults to the existing local endpoint at `127.0.0.1:6380`. |
| Scheduler | `src/scheduler/schedulerService.js` polls due cron workflows every ten seconds, publishes jobs, and advances schedules. |
| Worker and DAG | `src/workers/executionWorker.js` consumes jobs. The DAG validates dependencies on creation, runs ready steps in batches, and tracks execution and step state in PostgreSQL. |
| Observability and DLQ | Pino records process and execution events. API, worker, and scheduler expose liveness endpoints. At the baseline the DLQ consumer exists, with no execution failure forwarding path. |

At the baseline, manual jobs request five attempts, scheduled jobs have no retry options, and most worker failures are caught before BullMQ sees them. Step retries are in-memory and job redelivery can rerun completed steps.

## Approved implementation sequence

| Subphase | Scope and completion gate |
|---|---|
| 7.1 · Observability | Structured logging and process health checks, extended in 7.6 with readiness, request correlation, metrics and protected diagnostics. |
| 7.2 · Step retries and timeouts | Step-level retry limits, backoff and deadlines, with durable retry budgets and external-effect safeguards completed in 7.3. |
| 7.3.1 · Security and configuration | Remove hashes from auth responses, validate inputs and startup settings, constrain outbound HTTP, sanitize errors, bind jobs to persisted ownership, and guard deletion while executions are nonterminal. Verify in isolation. |
| 7.3.2 · Migrations and test foundation | Add additive migrations and Node test infrastructure. Introduce execution identity, snapshots, claims, durable checkpoints, cron occurrence uniqueness, outbox, and terminal failure storage. Preserve legacy rows and test against isolated PostgreSQL and Redis. |
| 7.3.3 · Transactional outbox and unified dispatch | Commit each execution and enqueue intent together. Atomically claim cron occurrences and advance the schedule. Publish with a deterministic BullMQ ID and share queue defaults across producers. |
| 7.3.4 · Checkpointing and replay protection | Resume from persisted checkpoints and a workflow snapshot. Fence stale worker writes. Review uncertain external effects unless the destination guarantees idempotency. |
| 7.3.5 · Failure classification and retry policies | Distinguish permanent workflow failures, safe transient step failures, retryable infrastructure failures, and uncertain external effects. Use five total job attempts, one-second exponential backoff, and bounded stall recovery. Persist the step retry budget. |
| 7.3.6 · Durable DLQ and reconciliation | Persist terminal infrastructure failures and DLQ outbox intents transactionally. Publish and consume idempotently. Reconcile queue and database state after missed events and terminal stalls. |
| 7.3.7A · Reliability and rollout rehearsal | Verify service processes and failure paths in isolation. Restore the recovered backup to a disposable cluster and rehearse migrations, rollback and safe startup. |
| 7.3.7B · Controlled live rollout | Account for old jobs and obtain explicit approval before migrating or restarting the recovered environment. |
| 7.3.8 · Historical review and documentation | Dry-run a comparison of the 184 historical queued executions with available queue evidence. Preserve source records and require explicit approval for any disposition or replay. Document startup and recovery procedures. |
| 7.4 · Manual API idempotency | Persist a receipt with the execution, snapshot and outbox intent. Verify retry and conflict behaviour across API processes, and rehearse the additive migration against a restored backup. |
| 7.5 · Distributed API rate limiting | Use Redis-backed Fastify limits for IPs, users, and endpoints. Keep manual request protection separate from new-execution admission and verify fail-closed behaviour without involving workers or the scheduler. |
| 7.6 · Monitoring and recovery | Separate liveness and dependency readiness. Expose protected diagnostics, metrics and bounded managed-execution evidence reconciliation without replaying workflow actions. |
| 8 · Developer experience and extensibility | Dashboard, CLI, portable definitions, trusted action registry, and OpenAPI. |
| 9 · Production deployment and distribution | Validated profiles, native deployment, reproducible artifacts, CI, measured performance, and controlled release verification. |

PostgreSQL owns workflow and execution outcomes. BullMQ owns delivery, retry timing, and stall detection. A stable queue ID protects delivery of one execution. API idempotency governs which intentional requests create executions.

## Configuration

Set process environment variables or provide a local `.env` in the package directory. Keep real credentials in local configuration. The API requires `PORT`, `DATABASE_URL`, and `JWT_SECRET`. The scheduler and execution worker require `DATABASE_URL`. Optional settings include `LOG_LEVEL`, `WORKER_HEALTH_PORT` (4001), `SCHEDULER_HEALTH_PORT` (4002), and `HTTP_ALLOWED_ORIGINS`.

`HTTP_ALLOWED_ORIGINS` accepts comma-separated exact HTTP(S) origins, including a port where applicable. An empty list disables HTTP actions. Use trusted public destinations. The worker rejects IP-literal URLs, nonpublic DNS results, redirects, ambient HTTP proxies, and userinfo in URLs. HTTP actions have a default deadline of ten seconds, a maximum of thirty seconds, and a one MiB limit per request and response body.

Signup accepts passwords up to bcrypt's 72-byte input limit. Login continues to accept historical password inputs within the request schema's size bound. Auth responses contain public user fields and the JWT.

For a new checkout, copy [`.env.example`](Orqestra/.env.example) to `.env` and fill the database connection and a unique JWT secret for your environment. Keep `MIGRATION_DATABASE_URL` empty until a migration target is explicitly authorized. The default Redis endpoint is `127.0.0.1:6380` with prefix `bull`. Override the Redis settings consistently across processes for an isolated deployment. Set `SCHEDULER_ENABLED=false` to start without polling.

## Database migrations

Run the following from `Orqestra/` against an explicitly authorized target. Both commands use `MIGRATION_DATABASE_URL`, which is separate from the application connection.

```text
npm run migrate:status
npm run migrate
```

Status uses a read-only transaction and does not initialize migration tracking. Apply holds a PostgreSQL transaction-scoped advisory lock, checks the stored filename and SHA-256 checksum for each applied version, and commits the pending batch and its tracking records together. A failure rolls back the pending batch. A concurrent runner waits for the lock, with a ten-second lock timeout. Migrations must use sequential numbered SQL files and leave transaction control to the runner. Add a new migration to change an applied schema.

- `0001_recovered_baseline.sql` creates the four application tables on a fresh database and verifies the recovered PostgreSQL 16 column types, defaults, nullability, and keys when adopting existing tables. Extra columns are preserved. Incompatible definitions stop the migration for review.
- `0002_execution_reliability_foundation.sql` adds nullable execution identity, snapshot, claim, and checkpoint fields, and partial unique indexes for managed jobs, cron occurrences, and step checkpoints. An outbox and failure ledger provide storage for later subphases. The ledger and outbox keep their execution references if legacy workflow deletion cascades through execution history. There is no execution backfill, automatic dispatch, or replay.
- `0003_checkpoint_idempotency.sql` adds a nullable stable HTTP key and replay deadline to step checkpoints. The constraint requires both or neither. Existing rows retain null values.
- `0004_http_replay_contract.sql` adds a nullable contract fingerprint to checkpoints. A keyed checkpoint created before this migration cannot prove its original contract revision and is ineligible for replay. The migration leaves existing evidence intact.
- `0005_durable_failure_evidence.sql` adds sanitized queue evidence to the failure ledger, an outbox cancellation timestamp, and partial indexes for managed executions and unreceived notices. It adds no tables and rewrites no historical outcomes.
- `0006_api_idempotency.sql` adds durable manual trigger receipts. It adds one table and its unique indexes without rewriting or backfilling existing records.

Applying migrations to the recovered database requires separate approval. Application startup does not run migrations.

## Transactional dispatch

The manual trigger returns HTTP 202 with the execution ID and `pending` status after PostgreSQL commits. Manual and scheduled triggers both save the execution, action configuration snapshot, deterministic `execution-<id>` job ID, and outbox intent in one transaction. The scheduler also claims the exact due occurrence and advances its schedule in that transaction. It advances to the next future occurrence after claiming an overdue one.

An optional `Idempotency-Key` gives the manual trigger a durable acceptance receipt in that same transaction. A transaction-scoped PostgreSQL lock serializes the authenticated user, operation, and key. The table enforces uniqueness on the exact scope, stores only a digest of the key, and fingerprints the normalized workflow ID. Retries return the original acceptance. Distinct workflow IDs conflict under a reused key. Accepted receipts have no automatic expiry and survive execution deletion. See the [API example](README.md#idempotent-manual-execution).

The API combines a global IP policy, authenticated-user policies, and shared endpoint budgets. For manual triggers, it checks new-execution admission inside the PostgreSQL transaction after receipt lookup and ownership validation. A denied admission rolls back acceptance. A replay never checks the admission counter. See [API limits and defaults](README.md#api-rate-limits).

Run `npm run dispatch` as a separate process after the migrations are applied to the approved target. Dispatchers use expiring 30-second PostgreSQL leases and row locks to claim work. Redis failures leave the execution and intent intact and make the intent eligible again after five seconds. After Redis accepts the deterministic ID, acknowledgment advances only a still-pending execution and only with the current lease token. Completed and failed BullMQ jobs are retained so an abandoned acknowledgment can be recovered without creating a second job while the Redis evidence exists.

Manual and scheduled jobs share five configured attempts and a one-second exponential backoff. Existing unmanaged executions receive no new intents and are excluded from outbox dispatch. Enable the new producers, dispatcher, and compatible worker together during a separately approved cutover.

## Worker checkpoints and external replay

Managed workers claim the execution by its job ID, workflow, and owner. The PostgreSQL lease lasts 30 seconds and renews every 10 seconds. Each checkpoint write locks the execution row and verifies the current token and lease. A controlled redelivery can claim an expired managed lease, rebuild the DAG from the stored snapshot, and resume without calling handlers for already successful steps. Completed outputs, retry counts, and first start times remain in PostgreSQL. Workflow success requires every checkpoint to be terminal and successful. Independent branches finish even if another branch fails or needs review.

Before invoking an action, the worker commits its start evidence. An HTTP outcome without confirmed completion is marked `uncertain` and fails the execution with `external_outcome_uncertain` unless a valid downstream idempotency contract allows the same action to resume. Configure `HTTP_IDEMPOTENT_ENDPOINTS` as comma-separated exact method and HTTPS URL entries with an optional contract revision, such as `POST https://api.example.com/actions v2`. The default revision is `v1`. Endpoints must also be in `HTTP_ALLOWED_ORIGINS`. Configure only endpoints whose upstream contract guarantees the same outcome for a repeated `Idempotency-Key` and retains that key for at least 24 hours. Remove the entry or change its revision if the upstream contract changes. Recovery requires the original key, a matching method/URL/revision fingerprint, and time remaining in the stored replay window. No HTTP method is inferred safe by default.

Lease checks fence database writes. An external call already in progress may still finish after ownership changes, so recovery relies on the recorded action evidence and the downstream contract. Runs from before checkpoint deployment that have no lease are left for reconciliation. Historical unmanaged runs remain excluded.

## Failure classification and retry limits

| Category | Outcome |
|---|---|
| Transient infrastructure | Retry known PostgreSQL connection, lock, and serialization failures. Release the fenced claim and return the execution to `queued` if PostgreSQL is reachable. |
| Permanent workflow or exhausted step | Record the failed step and skip its dependents. Finish independent branches, then fail the workflow and BullMQ job without a full-workflow retry. |
| Invalid or unsupported data | Fail permanently. Invalid ownership/job identity causes no execution write. Invalid snapshots and unsupported actions are recorded when the worker owns the execution. |
| Uncertain external outcome | Record `external_outcome_uncertain`, block dependents, and stop automatic replay. |
| Lost fencing token or active claim | A superseded worker cannot write or renew. A retry delivery can wait up to 31 seconds for an existing lease to expire within that delivery. |
| Terminal duplicate | Acknowledge recorded success or return a terminal failure based on PostgreSQL. Never invoke a handler again. |
| Unexpected internal error | Fail closed with a sanitized classification. Preserve the cause internally and write terminal evidence only with a valid claim. |

BullMQ 5.77.3 increments `attemptsStarted` on reservation and `attemptsMade` on completed or failed processor outcomes. A crash recovered as stalled can consume a start without incrementing `attemptsMade`. The queue allows at most five configured attempts with exponential delays of 1, 2, 4, and 8 seconds and one stalled-job recovery. The worker rejects any further reservation before processing, and PostgreSQL atomically caps admitted claims at five even if Redis attempt evidence is lost. The queue-wide stall detector may reserve a legacy delivery again, but the worker rejects it before reading or modifying execution state.

Managed state progresses from `pending` to `queued` to `running`. A retryable failure can return it to `queued` under the same fence. Crash recovery reclaims an expired `running` lease. PostgreSQL finalizes success or failure without changing resolved checkpoint rows. Successful outputs are available to dependent handlers through the execution context, including on recovery. Each step keeps its existing retry budget and exponential delays. A new BullMQ attempt does not replenish that budget. A permanent HTTP rejection is not retried as transient, and an unconfirmed external outcome is kept uncertain.

On exhaustion, the worker records a sanitized failure code, clears the lease, and preserves the snapshot and checkpoints if it can safely write to PostgreSQL. If the final write is unavailable or BullMQ stops a stalled delivery before the processor runs, PostgreSQL can remain nonterminal until reconciliation observes the retained BullMQ failure.

## Durable dead-letter notices and reconciliation

Eligible managed failures are infrastructure or processor-start exhaustion, terminal stalls, uncertain external outcomes, internal failures, corrupt execution data, and missing or contradictory queue evidence requiring investigation. Ordinary terminal workflow failures remain in execution history. Duplicate delivery cannot create another record, and losing a fence does not dead-letter an execution with a valid owner.

The worker or reconciler commits the PostgreSQL outcome, one failure record per execution, and one `dlq.publish` outbox intent in the same transaction. The ledger holds a sanitized reason, execution and workflow references, processor-start count, available queue counters and completion time, receipt timestamp, and a flag for unresolved HTTP action evidence. It does not copy the workflow snapshot, checkpoint outputs, or raw BullMQ failure text. The first durable failure classification is preserved as later observations enrich its queue evidence.

Use `npm run dispatch` and `npm run dlq:consume` from `Orqestra/` after migrations and rollout have been separately approved. The dispatcher gives each outbox type a batch of up to 20 per tick. Outbox claims last 30 seconds. A Redis error leaves an intent eligible after five seconds. The DLQ uses deterministic `dlq-<execution-id>` notices with only the execution ID in the payload. BullMQ retains completed and failed notices. The consumer records receipt once and invokes no actions. If acknowledged notice evidence disappears before receipt, a later pass can reopen the **notice** intent without rerunning the execution. A retained failed notice stays available for operator inspection.

The dispatch process reconciles every ten seconds after the preceding pass, using keyset batches of 25 managed executions and 25 unreceived notices. Redis operations happen outside PostgreSQL transactions. Before a transition, the reconciler locks the managed execution, rechecks its observed version and fence, then locks its original outbox row. Eligible notices whose disappearance follows a recent publication have a 30-second grace period. Reconciliation resweeps after restart and does not depend on BullMQ failure events.

| Evidence | Reconciliation action |
|---|---|
| Valid worker lease, or queue job still active, waiting, or delayed | Leave execution and retry budget intact. |
| Confirmed terminal BullMQ failure and unresolved PostgreSQL execution without a valid lease | Finalize as failed, record sanitized stall or failure evidence, and enqueue a durable notice. |
| Redis unavailable | Defer all queue-based decisions. A known eligible PostgreSQL terminal failure can still create its durable notice. |
| Job absent after publication grace, or absent with previous admission evidence and no valid lease | Record a delivery review. Preserve all checkpoints and prevent republishing the original execution. |
| Initial unpublished intent with no admitted processor | Leave delivery to the transactional outbox. |
| PostgreSQL success with BullMQ failure, or BullMQ completion without a matching PostgreSQL outcome | Record an outcome conflict. Preserve PostgreSQL success and require review for unresolved outcomes. |
| Eligible PostgreSQL failure already terminal | Repair missing ledger or outbox state without changing the outcome. |

The reconciler cannot infer an external action outcome from queue metadata. Queue inspection, review, and DLQ receipt never authorize workflow replay. If both the PostgreSQL final write and Redis evidence are lost, review can identify missing evidence but cannot recover the original reason. Phase 7.3.7 covers controlled rollout and operation against an approved environment. Phase 7.3.8 owns historical execution review.

## Automated tests

`npm test` runs the Node test runner's configuration and outbound HTTP checks with a loopback fixture and synthetic DNS. No PostgreSQL or Redis instance is required.

`npm run test:integration` provisions a temporary PostgreSQL cluster and a separate authenticated, nonpersistent Redis process on unused loopback ports. It covers dispatch rollback, Redis unavailability, concurrent publishers and cron polls, dispatcher termination after publication, and checkpoint recovery after a worker process exits during an action. It stops the disposable servers after testing and does not consume the development PostgreSQL or Redis connection settings.

Use PostgreSQL 16 binaries on `PATH`, or set `TEST_PG_BIN` to the directory containing `initdb`, `postgres`, and `pg_ctl`. Redis 7 can come from `PATH`, `TEST_REDIS_BIN`, or an existing WSL distribution. On the recovered Windows development machine, use PowerShell from `Orqestra/`:

```powershell
$env:TEST_PG_BIN = 'C:/Program Files/PostgreSQL/16/bin'
$env:TEST_REDIS_WSL_DISTRO = 'Ubuntu'
npm.cmd test
npm.cmd run test:integration
```
# Release candidate follow-up

The original nine phases remain complete. The rc.9 integration increment adds workflow-scoped API keys, signed private webhooks, deterministic branches and origin-bound encrypted HTTP credentials on the existing dispatch and checkpoint path. Public execution and registration remain gated on verified hosted infrastructure. [Developer integration guide](INTEGRATIONS.md) · [Prioritized follow-up](PRODUCT_IMPROVEMENTS.md#rc10-priorities)
# rc.11 release verification

The nine original roadmap phases remain complete. rc.11 adds a managed local restart path, browser session controls and durable opt-in alerts. The release passed the isolated database and Redis suite, three-browser CI and reproducible packaging. Approved additive migrations 0014–0015 and the guarded native and public rollouts passed. Real hosted auth, public execution and provider delivery remain gated on authorized isolated infrastructure. [Hosting decision](HOSTED_STAGING.md) · [Verified deployment](OPERATIONS.md#verified-100-rc11-cutover) · [Post-release priorities](PRODUCT_IMPROVEMENTS.md)

# rc.12 release verification

Orqestra Self-hosted now has revision-checked workflow sync, deadline-bounded SDK polling, starter projects and a verified Compose path. The guarded local upgrade and Vercel static release passed with no database migration or grant change. Real OAuth and provider delivery require authorized hosted staging. The self-hosted stable gates cover installation, independent onboarding, resource and recovery rehearsals, documentation and distribution approval. [Verified deployment](OPERATIONS.md#verified-100-rc12-cutover) · [Stable release gates](STABLE_RELEASE.md)
