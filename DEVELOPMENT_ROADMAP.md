# Orqestra development roadmap

Phase 7.3 starts at `bc12eba` on branch `phase-7.3`. The Node.js 20+ CommonJS package lives in `Orqestra/`.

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
