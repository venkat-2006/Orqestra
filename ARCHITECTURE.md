# Orqestra architecture

This guide describes the rc.13 source tree, not proof of a live deployment or stable release. Start with the [README](README.md) and [installation guide](INSTALL.md).

## System boundaries

Orqestra is a private workflow orchestrator. The API accepts an owner's workflow definitions and execution requests. PostgreSQL stores durable state; Redis and BullMQ deliver jobs to worker processes. Optional cron and private webhooks produce work through controlled admission paths. The public product site and playground run without the runtime.

| Component | Implementation | Purpose |
|---|---|---|
| API | [Fastify application](Orqestra/src/api.js), [server](Orqestra/src/server.js) | Authenticates, validates and admits requests; exposes workflow, execution and operational routes. |
| Workflow definitions | [Workflow module](Orqestra/src/modules/workflow/) | Owner-scoped definitions, graph validation, inputs, revision history, private webhook configuration. |
| Durable state | [PostgreSQL migrations](Orqestra/migrations/) | Workflow revisions, execution snapshots, checkpoints, acceptance receipts, outbox and failure records. |
| Scheduling | [Scheduler](Orqestra/src/scheduler/schedulerService.js) | Claims due cron occurrences and advances schedules when enabled. |
| Delivery | [Outbox dispatcher](Orqestra/src/queue/outboxDispatcher.js), [execution queue](Orqestra/src/queue/executionQueue.js) | Retries publication of committed intents using deterministic job identity. |
| Execution | [Worker](Orqestra/src/workers/executionWorker.js), [managed DAG executor](Orqestra/src/engine/dag/managedExecutor.js) | Claims a fenced execution lease, evaluates ready steps and persists evidence. |
| Recovery | [Dead-letter module](Orqestra/src/deadletter/) | Reconciles unresolved managed executions with queue evidence; records failures or review requirements. |
| Clients | [Web app](Orqestra/web/), [CLI](Orqestra/cli/), [SDK](Orqestra/sdk/) | Authoring, application integration and execution inspection. |

## Execution lifecycle

```mermaid
sequenceDiagram
    participant C as Client
    participant A as API
    participant P as PostgreSQL
    participant D as Dispatcher
    participant Q as BullMQ
    participant W as Worker
    C->>A: Authenticated trigger + optional idempotency key
    A->>P: Validate ownership / admission; commit snapshot and outbox
    P-->>A: Committed execution ID
    A-->>C: 202 Accepted (pending)
    D->>P: Claim unpublished outbox intent
    D->>Q: Publish deterministic execution job
    D->>P: Acknowledge publication
    Q->>W: Deliver job (may redeliver)
    W->>P: Claim fenced lease
    loop Ready DAG steps
        W->>P: Persist start and outcome checkpoints
    end
    W->>P: Persist terminal execution outcome
    C->>A: Inspect execution
    A->>P: Read owner-scoped evidence
    A-->>C: Execution and checkpoint status
```

The diagram shows the normal manual path. Publication acknowledgment can race with worker processing; state transitions are guarded. The scheduler and private webhook paths have their own intake controls but use the durable execution machinery.

A 202 response confirms acceptance, not completion. Repeated requests with equivalent explicit inputs and the same scoped idempotency key return the original acceptance. An intentional new execution needs a fresh key. Editing a definition does not rewrite the snapshot of an already accepted execution.

## DAG semantics

A workflow contains steps with unique IDs and explicit dependencies. Validation rejects missing dependencies and cycles. Independent ready steps can run concurrently. Branch conditions permit selected paths and joins; skipped steps and step outcomes remain visible in execution evidence. Review [the order-routing example](Orqestra/examples/order-routing.yaml) for a graph that does not require a remote provider.

## Reliability boundaries

| Situation | Design response |
|---|---|
| Redis is unavailable after an acceptance commits | The committed outbox intent survives for a later publication attempt. |
| Worker exits after confirming a successful step | A compatible redelivery can reclaim an expired lease and reuse the recorded checkpoint. |
| Old worker resumes after losing its lease | Fencing prevents stale durable state writes; it cannot undo an already initiated external effect. |
| External HTTP outcome is ambiguous | Stop automatic replay unless the original downstream idempotency contract is still valid. |
| Queue evidence is missing or contradictory | Record review or reconciliation evidence; do not infer a successful side effect or authorize replay. |
| Historical unmanaged work exists | Preserve its records; do not assume it can be safely resumed by the managed worker. |

This is **at-least-once delivery with guarded recovery**, not exactly-once external execution. The inbound API key, BullMQ job identity and a downstream HTTP idempotency contract address different reliability boundaries. See [the technical roadmap](DEVELOPMENT_ROADMAP.md#worker-checkpoints-and-external-replay) and [operations guidance](OPERATIONS.md).

## Deployment and trust boundaries

- Five supervised application roles: API, worker, dispatcher, dead-letter consumer and scheduler.
- PostgreSQL runtime and migration credentials are separate. Migrations are explicitly invoked, not applied on application startup.
- Private loopback defaults, distinct operator capability, scoped owner access and opt-in outbound origins and provider features. The public static artifact contains no authenticated dashboard or execution API.
- rc.13 defaults cap workflows at 100 per owner and unfinished managed executions at 25 per owner. Definition and serialized step output caps are 256 KiB and 1 MiB respectively. Retention, aggregate growth and capacity still need operational planning.

Refer to [production deployment](PRODUCTION.md), [security](SECURITY.md), [qualification](QUALIFICATION.md) and [release gates](STABLE_RELEASE.md) for the operational requirements and limitations.
