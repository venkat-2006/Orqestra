<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="Orqestra/web/public/brand/lockup-dark.svg">
    <img src="Orqestra/web/public/brand/lockup-light.svg" alt="Orqestra" width="320">
  </picture>
</p>

<h3 align="center">
  Durable orchestration. Reliable execution. Developer-first automation.
</h3>

<p align="center">
  A self-hosted workflow orchestration engine built for reliable,
  observable, and checkpoint-driven execution.
</p>

<p align="center">
  <a href="https://orqestra-engine.vercel.app/">Website</a> •
  <a href="https://orqestra-engine.vercel.app/playground/">Playground</a> •
  <a href="INSTALL.md">Installation</a> •
  <a href="DEVELOPMENT.md">Documentation</a> •
  <a href="https://orqestra-engine.vercel.app/docs/api/">API Reference</a> •
  <a href="DEVELOPMENT_ROADMAP.md">Roadmap</a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/version-1.0.0--rc.13-blue?style=flat-square" alt="Version">
  <a href="https://github.com/venkat-2006/Orqestra/actions/workflows/verify.yml">
    <img src="https://github.com/venkat-2006/Orqestra/actions/workflows/verify.yml/badge.svg?branch=main" alt="CI">
  </a>
  <img src="https://img.shields.io/badge/Node.js-22.13%2B-339933?style=flat-square&logo=nodedotjs&logoColor=white" alt="Node.js">
  <img src="https://img.shields.io/badge/PostgreSQL-16-4169E1?style=flat-square&logo=postgresql&logoColor=white" alt="PostgreSQL">
  <img src="https://img.shields.io/badge/Redis-7-DC382D?style=flat-square&logo=redis&logoColor=white" alt="Redis">
  <img src="https://img.shields.io/badge/Deployment-Self--Hosted-blueviolet?style=flat-square" alt="Deployment">
</p>

---

## Overview

**Orqestra** is an open-source, self-hosted developer workflow orchestration
engine designed to execute complex workflows reliably and provide
durable evidence of their execution.

It enables developers to define workflows as Directed Acyclic Graphs
(DAGs), trigger executions through APIs, private webhooks or schedules,
and monitor their progress through a visual workspace, CLI or SDK.

Unlike basic task schedulers, Orqestra focuses on durable execution
state, checkpoint-based recovery, transactional job dispatch,
idempotent requests and observable failure handling.

Orqestra brings together:

- A durable workflow execution engine.
- Distributed background job processing.
- A visual workflow editor and execution dashboard.
- A REST API, command-line interface and developer SDK.
- Workflow-as-code using portable JSON and YAML definitions.
- Self-hosted deployment and operational controls.

> **Release status:** Orqestra is currently at `1.0.0-rc.13`.
> Stable v1.0.0 publication on GitHub Releases is pending independent
> onboarding and final promotion approval. The public playground and
> documentation are free. Managed cloud execution is unavailable.
> Real OAuth and external provider delivery remain unverified.

---

## Table of Contents

- [Key Features](#key-features)
- [Architecture](#architecture)
- [Execution Lifecycle](#execution-lifecycle)
- [Technology Stack](#technology-stack)
- [Getting Started](#getting-started)
- [Workflow as Code](#workflow-as-code)
- [Developer Interfaces](#developer-interfaces)
- [Reliability and Fault Tolerance](#reliability-and-fault-tolerance)
- [API Reference](#api-reference)
- [API Rate Limits](#api-rate-limits)
- [Observability and Operations](#observability-and-operations)
- [Security](#security)
- [Repository Structure](#repository-structure)
- [Testing](#testing)
- [Deployment](#deployment)
- [Documentation](#documentation)
- [Project Status](#project-status)
- [Contributing](#contributing)
- [License](#license)

---

## Key Features

### Workflow Orchestration

- DAG-based workflow execution.
- Dependency-aware task scheduling.
- Parallel execution of independent steps.
- Conditional branching and joins.
- Typed workflow inputs.
- Workflow validation and cycle detection.
- Immutable workflow revision history.
- Revision-aware synchronization and restoration.
- JSON and YAML import/export.
- Manual and cron-based execution.

### Execution Reliability

- Transactional outbox pattern.
- Durable PostgreSQL execution state.
- Redis-backed BullMQ job delivery.
- Persistent step-level checkpoints.
- Worker leases and fencing tokens.
- Configurable retry and backoff mechanisms.
- Dead-letter queues.
- Infrastructure failure reconciliation.
- Recovery of eligible interrupted executions.
- Protection against unsafe external action replay.
- Idempotent API execution requests.

### Developer Experience

- Visual workflow editor.
- Authenticated execution dashboard.
- Browser-based workflow playground.
- Reusable workflow templates.
- REST API with OpenAPI documentation.
- Command-line interface.
- JavaScript and TypeScript SDK.
- Workflow-scoped API keys.
- Application integration examples.
- Offline workflow validation and comparison.

### Monitoring and Operations

- Execution and step history.
- Searchable execution evidence.
- Structured logging.
- Service health checks.
- Dependency readiness checks.
- Prometheus-compatible metrics.
- Protected operator diagnostics.
- Execution failure alerts.
- Backup and disaster recovery procedures.

### Security

- Owner-scoped workflows and executions.
- JWT authentication.
- Revocable browser sessions.
- Scoped developer API keys.
- Private signed webhooks.
- Encrypted workflow credentials.
- Distributed API rate limiting.
- Outbound HTTP destination restrictions.
- Separate operator authentication.
- Explicitly managed database migrations.

---

## Architecture

Orqestra separates workflow admission, durable state management,
job delivery and execution into independently supervised components.

PostgreSQL acts as the durable source of truth, while Redis and
BullMQ provide background job delivery.

```mermaid
flowchart TD
    UI["React Dashboard"]
    CLI["Command-Line Interface"]
    SDK["JavaScript / TypeScript SDK"]
    EXT["External Applications"]

    UI --> API
    CLI --> API
    SDK --> API
    EXT --> API

    API["Fastify REST API"]
    AUTH["Authentication and Authorization"]
    PG[("PostgreSQL")]

    API --> AUTH
    API --> PG

    SCHED["Cron Scheduler"]
    SCHED --> PG

    PG --> OUTBOX["Transactional Outbox Dispatcher"]
    OUTBOX --> REDIS[("Redis / BullMQ")]

    REDIS --> WORKER["Execution Worker"]
    WORKER --> DAG["DAG Execution Engine"]

    DAG --> CHECKPOINT["Persistent Step Checkpoints"]
    CHECKPOINT --> PG

    DAG --> FAILURE["Failure Handling"]
    FAILURE --> PG

    OUTBOX --> DLQ["Dead-Letter Delivery"]
    DLQ --> PG

    API --> OPS["Operational Diagnostics"]
    OPS --> PG
    OPS --> REDIS
```

### Core Components

| Component | Responsibility |
|---|---|
| Fastify API | Authentication, validation, workflow management and execution admission |
| PostgreSQL | Durable workflow, execution, revision and checkpoint storage |
| Redis | Queue infrastructure and distributed rate-limit state |
| BullMQ | Background job delivery and retry infrastructure |
| Outbox Dispatcher | Reliable publication of committed execution intents |
| DAG Engine | Dependency-aware execution and branching |
| Execution Worker | Worker claims, step execution and checkpoint persistence |
| Scheduler | Controlled admission of due cron workflows |
| Dead-Letter Consumer | Failure notice processing |
| Reconciler | Investigation and reconciliation of unresolved execution outcomes |
| React Dashboard | Workflow authoring and execution monitoring |
| CLI | Terminal-based workflow and execution management |
| SDK | Programmatic application integration |

For deeper technical details, see the [architecture guide](ARCHITECTURE.md),
[engineering decisions](docs/adr/README.md) and
[development roadmap](DEVELOPMENT_ROADMAP.md).

---

## Execution Lifecycle

```mermaid
sequenceDiagram
    participant C as Client
    participant A as API
    participant P as PostgreSQL
    participant D as Dispatcher
    participant Q as BullMQ
    participant W as Worker

    C->>A: Trigger workflow
    A->>P: Validate ownership and admission
    A->>P: Commit execution snapshot and outbox intent
    P-->>A: Execution ID
    A-->>C: 202 Accepted

    D->>P: Claim outbox intent
    D->>Q: Publish execution job
    D->>P: Acknowledge publication

    Q->>W: Deliver job
    W->>P: Claim execution lease

    loop Ready workflow steps
        W->>P: Persist step start
        W->>W: Execute step
        W->>P: Persist checkpoint
    end

    W->>P: Persist terminal execution outcome

    C->>A: Request execution status
    A->>P: Retrieve execution evidence
    A-->>C: Execution result
```

The execution engine supports at-least-once job delivery and
checkpoint-based recovery.

A successful API acceptance does not imply that a workflow has
already completed.

External actions are not automatically replayed when their
previous outcome is uncertain, unless a valid downstream
idempotency contract permits safe recovery.

---

## Technology Stack

| Layer | Technology |
|---|---|
| Runtime | Node.js |
| Backend Framework | Fastify |
| Primary Database | PostgreSQL |
| Distributed Queue | BullMQ |
| Queue Infrastructure | Redis |
| Frontend | React |
| Workflow Visualization | React Flow / XYFlow |
| Frontend Build Tool | Vite |
| Styling | Tailwind CSS and CSS |
| Authentication | JWT, bcrypt, optional OAuth |
| CLI | Commander.js |
| HTTP Client | Axios |
| Logging | Pino |
| API Specification | OpenAPI |
| Interactive API Documentation | Scalar |
| Workflow Definitions | JSON and YAML |
| Browser Testing | Playwright |
| Automated Testing | Node.js Test Runner |
| Static Analysis | ESLint and TypeScript |
| CI/CD | GitHub Actions |
| Containerization | Docker and Docker Compose |

---

## Getting Started

### Option 1 — Explore the Playground

Visit the public website:

**https://orqestra-engine.vercel.app/**

Explore workflow templates, the interactive playground,
developer documentation and API reference.

The public playground runs entirely in your browser. It does not
submit workloads to a hosted execution engine.

### Option 2 — Explore the Source Code

#### Prerequisites

- Node.js 22.13 or newer.
- npm.
- Git.

Clone the repository:

```bash
git clone https://github.com/venkat-2006/Orqestra.git
```

Enter the application directory:

```bash
cd Orqestra/Orqestra
```

Install dependencies:

```bash
npm ci
```

Inspect the CLI:

```bash
npm run cli -- --help
```

Validate an example workflow offline:

```bash
npm run cli -- workflow check examples/log-workflow.yaml
```

Offline workflow validation does not require a running
PostgreSQL or Redis instance.

### Option 3 — Run the Self-Hosted Runtime

#### Runtime Requirements

- Node.js 22 LTS (22.13 or newer) or 24 LTS, with npm.
- PostgreSQL 16.
- Redis 7.
- Windows or Linux.
- Docker and Docker Compose for optional container deployment.

Follow the [installation guide](INSTALL.md) to verify and extract a candidate archive, configure PostgreSQL and Redis, and pass preflight. Then run these five roles from the configured package directory:

```bash
node scripts/service.js api
node scripts/service.js worker
node scripts/service.js dispatcher
node scripts/service.js dlq
node scripts/service.js scheduler
```

Each command should run in a separate process after correctly
configuring the application, database and migration credentials.

With `PORT=3001` as shown in the installation guide, the local endpoints are:

| Interface | URL |
|---|---|
| Product Site | `http://127.0.0.1:3001/` |
| Dashboard | `http://127.0.0.1:3001/dashboard/` |
| API Reference | `http://127.0.0.1:3001/docs/api/` |
| OpenAPI Specification | `http://127.0.0.1:3001/openapi.json` |
| Readiness | `http://127.0.0.1:3001/ready` |
| Liveness | `http://127.0.0.1:3001/live` |

The dashboard requires a configured build and enabled dashboard
setting.

Follow the complete setup instructions before starting the runtime:

- [Installation Guide](INSTALL.md)
- [Development Guide](DEVELOPMENT.md)
- [Production Deployment](PRODUCTION.md)
- [Hosting Guide](HOSTING.md)

---

## Workflow as Code

Workflows can be defined using portable JSON or YAML documents
and stored alongside application source code.

### Example Workflow

```yaml
apiVersion: orqestra/v1
kind: Workflow
spec:
  name: Local log example
  trigger_type: manual
  config:
    steps:
      - id: hello
        type: log
        message: Orqestra is running
```

Validate the workflow:

```bash
npm run cli -- workflow check examples/log-workflow.yaml
```

Import the workflow into a configured and authenticated runtime:

```bash
npm run cli -- workflow import examples/log-workflow.yaml
```

Inspect an imported workflow:

```bash
npm run cli -- workflow inspect 42
```

Trigger an execution:

```bash
npm run cli -- workflow run 42
```

Replace `42` with the actual workflow ID returned by the API.

### Available Examples

| Example | Description |
|---|---|
| [Log Workflow](Orqestra/examples/log-workflow.yaml) | Basic standalone workflow |
| [Order Workflow](Orqestra/examples/order-workflow.yaml) | Application event processing |
| [Order Routing](Orqestra/examples/order-routing.yaml) | Conditional branching and joins |
| [Paused Schedule](Orqestra/examples/paused-schedule.yaml) | Scheduled workflow definition |
| [GitHub Issues](Orqestra/examples/github-issue-checkpoint.yaml) | GitHub event integration |
| [Slack Notification](Orqestra/examples/slack-notification.yaml) | Slack integration |
| [Discord Notification](Orqestra/examples/discord-notification.yaml) | Discord integration |

Explore additional
[developer starter projects](Orqestra/examples/starters/README.md).

---

## Developer Interfaces

### Visual Dashboard

The authenticated workspace provides:

- Visual DAG editing.
- Workflow creation and management.
- Dependency configuration.
- Schedule management.
- Workflow revision history.
- Execution status and history.
- Step-level checkpoint inspection.
- Protected operational evidence.

### Command-Line Interface

Orqestra includes a dedicated CLI for interacting with the
workflow engine from a terminal.

```bash
npm run cli -- --help
npm run cli -- workflow list
npm run cli -- workflow inspect 42
npm run cli -- execution history
npm run cli -- health
```

Protected commands require authentication against a configured
Orqestra runtime.

See the [Developer Guide](DEVELOPMENT.md) for detailed CLI usage.

### JavaScript and TypeScript SDK

The SDK allows existing applications to trigger workflows and
inspect execution results programmatically.

```javascript
import { OrqestraClient } from '@orqestra/sdk';

const client = new OrqestraClient({
  origin: process.env.ORQESTRA_API_ORIGIN,
  token: process.env.ORQESTRA_SESSION_TOKEN
});

export async function handlePaidOrder(event) {
  const receipt = await client.triggerWorkflow(
    process.env.ORDER_WORKFLOW_ID,
    {
      idempotencyKey: `paid-order-${event.id}`,
      inputs: {
        order_id: event.orderId,
        total_cents: event.totalCents
      }
    }
  );

  return receipt.execution_id;
}
```

This example requires an imported order workflow and a
properly configured server-side credential.

See:

- [SDK Documentation](Orqestra/sdk/README.md)
- [Application Integration Guide](INTEGRATIONS.md)
- [Developer Starters](Orqestra/examples/starters/README.md)

---

## Reliability and Fault Tolerance

Reliability is a central design objective of Orqestra.

### Transactional Outbox

Execution state and the corresponding dispatch intent are
committed together in PostgreSQL.

This prevents a committed execution from depending entirely
on the immediate availability of Redis.

### Persistent Checkpoints

Individual workflow steps record execution evidence in PostgreSQL.

Eligible interrupted executions can resume using previously
confirmed successful checkpoints instead of blindly rerunning
completed work.

### Worker Leases and Fencing

Execution workers claim managed executions using expiring leases.

Fencing protects durable execution state from stale worker
writes after ownership changes.

### Failure Recovery

The failure handling system distinguishes between different
failure categories and preserves evidence for investigation.

It includes:

- Bounded retries.
- Exponential backoff.
- Durable failure records.
- Dead-letter delivery.
- Infrastructure reconciliation.
- Uncertain external outcome handling.

### Idempotent manual execution

Clients can provide an `Idempotency-Key` when submitting
manual execution requests.

```powershell
$requestKey = [guid]::NewGuid().ToString()

curl.exe -X POST http://127.0.0.1:3001/executions/42/trigger `
  -H "Authorization: Bearer $env:ORQESTRA_TOKEN" `
  -H "Idempotency-Key: $requestKey"
```

| Request | Behavior |
|---|---|
| First valid request with a new key | Creates an execution and returns `202` |
| Same user, key, workflow and equivalent explicit inputs | Returns the original execution receipt |
| Same key with a different workflow or explicit inputs | Returns `409 Conflict` within the same user scope |
| Invalid key or input | Returns `400 Bad Request` |
| Temporary lock contention | May return `503`; retry with the same key |
| No idempotency key | Each valid request may create a new execution |

Keys are case-sensitive and support 1–128 characters from `A–Z`, `a–z`, `0–9`, `.`, `_`, `~`, and `-`. An omitted body, `{}` and `{"inputs":{}}` are equivalent. Reuse the same explicitly supplied input values; object key order has no effect, but changing a value or explicitly supplying a previously omitted default conflicts. Check current status with `GET /executions/{executionId}`.

Reuse the original key and explicit input values after a timeout,
throttled request or lost response. Generate a fresh key for a
new intended execution.

Accepted receipts do not automatically expire and may outlive
the corresponding workflow or execution.

API idempotency, queue delivery identity and external HTTP
action idempotency are separate reliability boundaries.

### Workflow Revision Protection

Workflow updates support optimistic concurrency control through
the `If-Workflow-Revision` header.

A stale revision returns `412 Precondition Failed`.

Previously accepted executions retain their original workflow
snapshots even when the current definition changes.

---

## API Reference

Orqestra provides a REST API for workflow management,
execution admission, inspection, identity and operations.

Selected endpoints:

| Method | Endpoint | Description |
|---|---|---|
| GET | `/live` | API liveness |
| GET | `/ready` | Dependency readiness |
| GET | `/health` | API health diagnostics |
| GET | `/workflows` | List owned workflows |
| GET | `/workflows/{id}` | Retrieve a workflow |
| PUT | `/workflows/{id}` | Update a workflow |
| POST | `/executions/{workflowId}/trigger` | Trigger a workflow |
| GET | `/executions/{executionId}` | Inspect an execution |
| GET | `/ops/status` | Protected operational status |
| GET | `/ops/metrics` | Protected operational metrics |

The complete contract is available in:

[OpenAPI Specification](Orqestra/docs/openapi.json)

Interactive documentation is also available through the
self-hosted runtime.

---

## API Rate Limits

Orqestra implements distributed rate limiting to protect
authentication, workflow management and execution admission.

| Policy | Default Limit |
|---|---|
| General IP requests | 120/min |
| Authenticated user requests | 240/min |
| Login by IP | 5/min |
| Login by account | 5/min |
| Signup by IP | 5/hour |
| Workflow reads | 120/min |
| Workflow writes | 30/min |
| Execution trigger requests | 60/min |
| New execution admission | 20/min |
| Execution reads | 120/min |
| Health requests | 60/min |
| Static assets | 180/min |

Rate limits can be configured using:

```text
API_RATE_<POLICY>_MAX
API_RATE_<POLICY>_WINDOW_MS
```

An accepted idempotency receipt replay does not consume a
new-execution admission allowance.

Throttled requests return `429` with a `Retry-After` header.

The API fails closed with `503` when a required Redis-backed
rate-limit policy cannot be enforced.

---

## Observability and Operations

Orqestra exposes structured diagnostics for monitoring
the runtime and investigating execution failures.

### Health Endpoints

- `/live` — Application liveness.
- `/ready` — PostgreSQL and Redis readiness.
- `/health` — API and rate-limit infrastructure diagnostics.

### Operator Endpoints

- `/ops/status`
- `/ops/metrics`
- `/ops/executions`
- `/ops/executions/{id}`

Operator endpoints require a separate protected operator
credential.

Available operational evidence includes:

- Execution outcomes.
- Request latency.
- API rejection counts.
- Queue depth.
- Outbox state.
- Dead-letter state.
- Service heartbeats.

Prometheus-compatible metrics support external monitoring.

Optional recovery operations can reconcile eligible confirmed
infrastructure failures without automatically replaying
external actions.

See the [Operations Runbook](OPERATIONS.md).

---

## Security

Orqestra is designed for controlled, private,
developer-managed infrastructure.

Its security controls include:

- Password authentication.
- JWT-based authorization.
- Owner-scoped resource access.
- Scoped developer API keys.
- Revocable browser sessions.
- Optional GitHub and Google OAuth.
- Signed private webhook delivery.
- Encrypted workflow credential storage.
- Credential key-ring rotation.
- Outbound HTTP origin restrictions.
- SSRF protection.
- API rate limiting.
- Separate operator authentication.
- Explicit production configuration.

Resource protections introduced in rc.13 include:

| Resource | Default Limit |
|---|---|
| Workflows per owner | 100 |
| Unfinished managed executions per owner | 25 |
| Workflow definition size | 256 KiB |
| Serialized step output size | 1 MiB per step |

These limits do not replace operational capacity planning,
storage monitoring or retention policies.

Never commit real credentials, environment files, private
keys, database backups or sensitive workflow data.

Refer to [SECURITY.md](SECURITY.md) for security architecture,
secret scanning and operational guidance.

---

## Repository Structure

The outer directory is the Git repository; the inner `Orqestra/`
is the application package containing `package.json`. Run npm commands
from that inner directory. The two source directories are intentional:
`Orqestra/src/` contains the Fastify backend and workers, while
`Orqestra/web/src/` contains the React frontend.

```text
Orqestra/
│
├── .github/
│   └── workflows/             # CI and release verification
│
├── deploy/                    # Docker, Compose and service deployment
│
├── Orqestra/
│   │
│   ├── src/
│   │   ├── config/            # Database and runtime configuration
│   │   ├── deadletter/        # Failure handling and reconciliation
│   │   ├── engine/            # DAG and action execution engine
│   │   ├── modules/           # Auth, workflows and executions
│   │   ├── observability/     # Metrics, logging and health
│   │   ├── plugins/           # Authentication and API policies
│   │   ├── portability/       # Workflow document handling
│   │   ├── queue/             # BullMQ and transactional dispatch
│   │   ├── reliability/       # Retry and failure policies
│   │   ├── scheduler/         # Cron workflow scheduler
│   │   ├── utils/             # Shared utilities
│   │   ├── workers/           # Execution workers
│   │   ├── api.js             # Fastify application
│   │   └── server.js          # API entry point
│   │
│   ├── cli/                   # Command-line interface
│   ├── sdk/                   # JavaScript and TypeScript SDK
│   ├── web/                   # Dashboard, website and playground
│   │   └── src/               # React frontend source
│   ├── docs/                  # OpenAPI specification
│   ├── examples/              # Workflow templates and starters
│   ├── migrations/            # Versioned PostgreSQL migrations
│   ├── scripts/               # Development and operational tools
│   ├── test/                  # Unit tests
│   ├── integration/           # Integration and reliability tests
│   ├── browser/               # Browser verification
│   └── package.json
│
├── README.md
├── INSTALL.md
├── DEVELOPMENT.md
├── DEVELOPMENT_ROADMAP.md
├── SECURITY.md
├── OPERATIONS.md
├── PRODUCTION.md
├── QUALIFICATION.md
├── BENCHMARK.md
└── CHANGELOG.md
```

---

## Testing

Orqestra includes automated tests covering application
behavior, reliability, security and deployment qualification.

Run the following commands from the `Orqestra/` application
package directory.

### Unit Tests

```bash
npm test
```

### Integration Tests

```bash
npm run test:integration
```

### Browser Tests

```bash
npm run test:browser
```

### Code Quality Checks

```bash
npm run lint
npm run typecheck
npm run syntax
```

### Release Verification

```bash
npm run test:release
```

### Disaster Recovery Verification

```bash
npm run test:recovery
```

### Performance Benchmark

```bash
npm run benchmark
```

Integration, browser, release and recovery verification require
additional dependencies and isolated infrastructure.

Never point development tests or test migrations at a deployed
or recovered production database.

The GitHub Actions pipeline performs automated verification,
including tests, code quality checks, integration verification
and reproducible release packaging.

See:

- [CI Workflow](.github/workflows/verify.yml)
- [Benchmark Documentation](BENCHMARK.md)
- [Qualification Evidence](QUALIFICATION.md)

---

## Deployment

### Self-Hosted Deployment

Orqestra Self-hosted is designed to run on infrastructure
managed by the developer or organization.

Available deployment approaches include:

- Native Windows deployment.
- Native Linux deployment.
- Linux service supervision.
- Docker and Docker Compose.
- Private staging environments.

### Release Packaging

The release process generates a versioned application archive
and checksum manifest.

```bash
npm run release:pack
```

The release archive contains the runtime, production web
assets, CLI, SDK, migrations and selected operational tools.

Use an approved and verified candidate archive for installation.

### Public Website

The public Orqestra website provides:

- Product information.
- Interactive browser playground.
- Workflow template gallery.
- Developer documentation.
- API reference.

The public website is a static deployment and does not expose
the private workflow execution runtime.

### Orqestra Cloud

A managed cloud edition is planned.

Public managed execution, unrestricted signup and public
webhook ingress are outside the current release scope.

See [Production Deployment](PRODUCTION.md) and
[Hosting Options](HOSTING.md).

---

## Documentation

| Documentation | Description |
|---|---|
| [Installation](INSTALL.md) | Runtime installation and setup |
| [Development](DEVELOPMENT.md) | Local development and CLI usage |
| [Architecture](ARCHITECTURE.md) | Runtime components, execution lifecycle and guarantees |
| [Engineering Decisions](docs/adr/README.md) | Architecture decision records |
| [Contributing](CONTRIBUTING.md) | Development and review guidelines |
| [Development Roadmap](DEVELOPMENT_ROADMAP.md) | Historical roadmap and engineering decisions |
| [Production](PRODUCTION.md) | Production deployment procedures |
| [Operations](OPERATIONS.md) | Monitoring, maintenance and recovery |
| [Security](SECURITY.md) | Security controls and practices |
| [Integrations](INTEGRATIONS.md) | Application and provider integrations |
| [OAuth](OAUTH.md) | GitHub and Google authentication |
| [Hosting](HOSTING.md) | Hosting and deployment considerations |
| [Hosted Staging](HOSTED_STAGING.md) | Private staging environment |
| [OpenAPI](Orqestra/docs/openapi.json) | REST API specification |
| [SDK](Orqestra/sdk/README.md) | SDK usage and examples |
| [Benchmarks](BENCHMARK.md) | Performance measurement methodology |
| [Qualification](QUALIFICATION.md) | Release qualification evidence |
| [Stable Release Gates](STABLE_RELEASE.md) | Stable release requirements |
| [Changelog](CHANGELOG.md) | Version history |
| [Release Notices](RELEASE_NOTICES.md) | Distribution and dependency notices |

---

## Project Status

| Component | Status |
|---|---|
| Core DAG Execution Engine | Implemented |
| Transactional Job Dispatch | Implemented |
| Persistent Checkpoints | Implemented |
| Failure Handling and Recovery | Implemented |
| REST API | Implemented |
| Workflow Editor and Dashboard | Implemented |
| Command-Line Interface | Implemented |
| JavaScript / TypeScript SDK | Implemented |
| Workflow Revision History | Implemented |
| Monitoring and Diagnostics | Implemented |
| Signed Private Webhooks | Optional |
| OAuth and External Integrations | Fixture-verified |
| Self-Hosted Release | Release Candidate |
| Stable v1.0.0 | Qualification Pending |
| Managed Cloud Edition | Planned |

Implementation status does not imply unrestricted production
readiness.

Current release decisions, technical evidence and known
limitations are documented in:

- [Qualification Evidence](QUALIFICATION.md)
- [Stable Release Gates](STABLE_RELEASE.md)
- [Development Roadmap](DEVELOPMENT_ROADMAP.md)

---

## Engineering Principles

Orqestra follows several core engineering principles:

1. Durable execution state takes precedence over transient
   queue state.
2. Recovery must preserve trustworthy execution evidence.
3. External side effects must not be blindly repeated.
4. Workflow and execution access must remain owner-scoped.
5. Operational visibility is essential for reliable systems.
6. Infrastructure failures must not silently discard accepted work.
7. Security-sensitive capabilities are explicitly enabled.
8. Release claims must be backed by verification evidence.

Orqestra does not claim exactly-once execution of arbitrary
external side effects.

---

## Contributing

Development changes should follow the [contributor guide](CONTRIBUTING.md)
and repository engineering guidelines in [AGENTS.md](AGENTS.md).

Before submitting changes:

- Keep changes focused and maintainable.
- Preserve workflow ownership and execution reliability.
- Validate untrusted inputs.
- Add relevant regression tests.
- Update affected API and developer documentation.
- Run applicable automated verification.
- Scan changes for accidentally exposed credentials.
- Obtain maintainer approval before committing or publishing
  changes according to the repository workflow.

Venkat maintains Orqestra. Use [GitHub Issues](https://github.com/venkat-2006/Orqestra/issues)
for bugs and feature requests, and follow the [security policy](SECURITY.md)
for private vulnerability reports. [Community support](SUPPORT.md) · [Data handling](PRIVACY.md)

---

## License

Orqestra Self-hosted is free and open-source software under the
[Apache License 2.0](LICENSE). Third-party components retain their own
terms and attribution. [Release notices](RELEASE_NOTICES.md)

---

<p align="center">
  <img src="Orqestra/web/public/brand/mark.svg" alt="Orqestra" width="48">
</p>

<h3 align="center">Orqestra</h3>

<p align="center">
  Built for developers. Designed for reliability.
</p>

<p align="center">
  <a href="https://orqestra-engine.vercel.app/">Website</a> •
  <a href="https://github.com/venkat-2006/Orqestra">GitHub</a> •
  <a href="DEVELOPMENT.md">Documentation</a> •
  <a href="DEVELOPMENT_ROADMAP.md">Roadmap</a>
</p>
