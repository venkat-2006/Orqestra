# Orqestra development roadmap

Phase 7.3 starts at `bc12eba` on branch `phase-7.3`. The Node.js 20+ CommonJS package lives in `Orqestra/`. Phase 7.3.1 is committed at `ebbbe02` and Phase 7.3.2 at `43a6e36`. Phase 7.3.3 implements transactional dispatch. Phase 7.3.4 is the next implementation gate.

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
| 7.3.1 · Security and configuration | Remove hashes from auth responses, validate inputs and startup settings, constrain outbound HTTP, sanitize errors, bind jobs to persisted ownership, and guard deletion while executions are nonterminal. Verify in isolation. |
| 7.3.2 · Migrations and test foundation | Add additive migrations and Node test infrastructure. Introduce execution identity, snapshots, claims, durable checkpoints, cron occurrence uniqueness, outbox, and terminal failure storage. Preserve legacy rows and test against isolated PostgreSQL and Redis. |
| 7.3.3 · Transactional outbox and unified dispatch | Commit each execution and enqueue intent together. Atomically claim cron occurrences and advance the schedule. Publish with a deterministic BullMQ ID and share queue defaults across producers. |
| 7.3.4 · Checkpointing and replay protection | Resume from persisted checkpoints and a workflow snapshot. Fence stale worker writes. Review uncertain external effects unless the destination guarantees idempotency. |
| 7.3.5 · Failure classification and retry policies | Distinguish permanent workflow failures, safe transient step failures, retryable infrastructure failures, and uncertain external effects. Use five total job attempts, one-second exponential backoff, and bounded stall recovery. Persist the step retry budget. |
| 7.3.6 · Durable DLQ and reconciliation | Persist terminal infrastructure failures and DLQ outbox intents transactionally. Publish and consume idempotently. Reconcile queue and database state after missed events and terminal stalls. |
| 7.3.7 · Integration tests and rollout | Verify real stalls, retries, crash windows, DLQ durability, and ownership in isolation. Account for old jobs before cutover. Get separate approval before migrating or restarting the recovered environment. |
| 7.3.8 · Historical review and documentation | Dry-run a comparison of the 184 historical queued executions with available queue evidence. Preserve source records and require explicit approval for any disposition or replay. Document startup and recovery procedures. |

PostgreSQL owns workflow and execution outcomes. BullMQ owns delivery, retry timing, and stall detection. A stable queue ID protects delivery of one execution. Manual request idempotency remains Phase 7.4.

## Configuration

Set process environment variables or provide a local `.env` in the package directory. Keep real credentials in local configuration. The API requires `PORT`, `DATABASE_URL`, and `JWT_SECRET`. The scheduler and execution worker require `DATABASE_URL`. Optional settings include `LOG_LEVEL`, `WORKER_HEALTH_PORT` (4001), `SCHEDULER_HEALTH_PORT` (4002), and `HTTP_ALLOWED_ORIGINS`.

`HTTP_ALLOWED_ORIGINS` accepts comma-separated exact HTTP(S) origins, including a port where applicable. An empty list disables HTTP actions. Use trusted public destinations. The worker rejects IP-literal URLs, nonpublic DNS results, redirects, ambient HTTP proxies, and userinfo in URLs. HTTP actions have a default deadline of ten seconds, a maximum of thirty seconds, and a one MiB limit per request and response body.

Signup accepts passwords up to bcrypt's 72-byte input limit. Login continues to accept historical password inputs within the request schema's size bound. Auth responses contain public user fields and the JWT.

For a new checkout, copy [`.env.example`](Orqestra/.env.example) to `.env` and fill the database connection and a unique JWT secret for your environment. Keep `MIGRATION_DATABASE_URL` empty until a migration target is explicitly authorized. The application still uses Redis at `127.0.0.1:6380`. Tests provision their own Redis endpoint.

## Database migrations

Run the following from `Orqestra/` against an explicitly authorized target. Both commands use `MIGRATION_DATABASE_URL`, which is separate from the application connection.

```text
npm run migrate:status
npm run migrate
```

Status uses a read-only transaction and does not initialize migration tracking. Apply holds a PostgreSQL transaction-scoped advisory lock, checks the stored filename and SHA-256 checksum for each applied version, and commits the pending batch and its tracking records together. A failure rolls back the pending batch. A concurrent runner waits for the lock, with a ten-second lock timeout. Migrations must use sequential numbered SQL files and leave transaction control to the runner. Add a new migration to change an applied schema.

- `0001_recovered_baseline.sql` creates the four application tables on a fresh database and verifies the recovered PostgreSQL 16 column types, defaults, nullability, and keys when adopting existing tables. Extra columns are preserved. Incompatible definitions stop the migration for review.
- `0002_execution_reliability_foundation.sql` adds nullable execution identity, snapshot, claim, and checkpoint fields, and partial unique indexes for managed jobs, cron occurrences, and step checkpoints. An outbox and failure ledger provide storage for later subphases. The ledger and outbox keep their execution references if legacy workflow deletion cascades through execution history. There is no execution backfill, automatic dispatch, or replay.

Applying migrations to the recovered database requires separate approval. Application startup does not run migrations.

## Transactional dispatch

The manual trigger returns HTTP 202 with the execution ID and `pending` status after PostgreSQL commits. Manual and scheduled triggers both save the execution, action configuration snapshot, deterministic `execution-<id>` job ID, and outbox intent in one transaction. The scheduler also claims the exact due occurrence and advances its schedule in that transaction. It advances to the next future occurrence after claiming an overdue one.

Run `npm run dispatch` as a separate process after the migrations are applied to the approved target. Dispatchers use expiring 30-second PostgreSQL leases and row locks to claim work. Redis failures leave the execution and intent intact and make the intent eligible again after five seconds. After Redis accepts the deterministic ID, acknowledgment advances only a still-pending execution and only with the current lease token. Completed and failed BullMQ jobs are retained so an abandoned acknowledgment can be recovered without creating a second job while the Redis evidence exists.

Manual and scheduled jobs share five configured attempts and a one-second exponential backoff. **The worker suppresses processor retry and stalled-job replay until checkpointing and failure classification are ready.** It checks the managed job ID, claims only pending or queued executions, and uses the stored snapshot. Existing unmanaged executions receive no new intents and are excluded from outbox dispatch. Enable the new producers, dispatcher, and compatible worker together during a separately approved cutover. Redis data loss and terminal job reconciliation remain follow-up work.

## Automated tests

`npm test` runs the Node test runner's configuration and outbound HTTP checks with a loopback fixture and synthetic DNS. No PostgreSQL or Redis instance is required.

`npm run test:integration` provisions a temporary PostgreSQL cluster and a separate authenticated, nonpersistent Redis process on unused loopback ports. It also tests dispatch rollback, Redis unavailability, concurrent publishers and cron polls, and dispatcher termination after publication. It stops the disposable servers after testing and does not consume the development PostgreSQL or Redis connection settings.

Use PostgreSQL 16 binaries on `PATH`, or set `TEST_PG_BIN` to the directory containing `initdb`, `postgres`, and `pg_ctl`. Redis 7 can come from `PATH`, `TEST_REDIS_BIN`, or an existing WSL distribution. On the recovered Windows development machine, use PowerShell from `Orqestra/`:

```powershell
$env:TEST_PG_BIN = 'C:/Program Files/PostgreSQL/16/bin'
$env:TEST_REDIS_WSL_DISTRO = 'Ubuntu'
npm.cmd test
npm.cmd run test:integration
```
