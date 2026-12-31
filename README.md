# Orqestra 🚀

Orqestra Self-hosted runs the workflow engine, dashboard, CLI and SDK on infrastructure you manage. Orqestra Cloud is planned. The public site provides the free playground, templates and documentation. [Install Self-hosted](INSTALL.md) · [Stable release gates](STABLE_RELEASE.md)

Define versioned DAG workflows, trigger them manually or on a schedule, and inspect persisted executions and step evidence. Orqestra uses PostgreSQL for durable state and Redis with BullMQ for delivery. It runs on Windows and Linux with native dependencies.

## Install the release candidate

Use a verified release tarball, check its SHA-256, and install runtime dependencies from its shrinkwrap. The archive includes the API, product site, dashboard, CLI and migrations. The default deployment is private and binds to loopback. [Installation instructions](INSTALL.md) · [Production setup](PRODUCTION.md) · [Hosting options](HOSTING.md)

Import an order workflow from Git, issue a workflow-scoped API key, and submit an event from the bundled Node.js SDK. The workspace shows the persisted decision, skipped path and join result. [Application integration guide](INTEGRATIONS.md) · [Private staging](HOSTED_STAGING.md)

The public site at `/` links to the browser-only playground, workflow templates and developer documentation. Authenticated workflow management stays at `/dashboard/`. The playground uses local simulation data and never submits work to the API.

## Developer tools

- The React dashboard lives at `/dashboard/` when `DASHBOARD_ENABLED=true` and the production assets have been built. Sign in to create and edit workflow graphs, run workflows, review outcomes and configure schedules. Operations evidence requires a separate operator capability.
- From `Orqestra/`, run `npm.cmd run cli -- --help` for CLI commands. The CLI supports Windows credential storage, owner-scoped workflow management, idempotent execution requests, JSON output and protected diagnostics.
- Import or export a versioned JSON or YAML workflow. Start from the [log example](Orqestra/examples/log-workflow.yaml) or [paused schedule template](Orqestra/examples/paused-schedule.yaml). Access the [OpenAPI document](Orqestra/docs/openapi.json) in Git or at `/openapi.json`.

Install and build using Node.js 22.13 or newer and `npm.cmd ci`. See the [developer guide](DEVELOPMENT.md) for Windows startup, isolated tests, CLI examples and trusted action registration.

## Idempotent manual execution

Send `Idempotency-Key` on `POST /executions/{workflowId}/trigger` to retry the same authenticated request safely. Generate one opaque key per intended run and keep it until the `202 Accepted` response is confirmed. In PowerShell, with an existing JWT in `ORQESTRA_TOKEN`, reuse `$requestKey` on retries:

```powershell
$requestKey = [guid]::NewGuid().ToString()
curl.exe -X POST http://127.0.0.1:3001/executions/42/trigger `
  -H "Authorization: Bearer $env:ORQESTRA_TOKEN" `
  -H "Idempotency-Key: $requestKey"
```

| Request | Response |
|---|---|
| First valid request with a new key | `202` with `execution_id` and `status: pending` |
| Same user, key, and workflow ID | Same `202` receipt and execution ID, even after the execution finishes |
| Same user and key for another workflow ID | `409` |
| Invalid or repeated key header, or keyed request carrying input | `400` |
| Contended keyed request exceeds the database lock wait | `503`. Retry with the same key. |
| Header omitted | Each valid request can create a new execution. |

Keys are case-sensitive and allow 1–128 characters from `A–Z`, `a–z`, `0–9`, `.`, `_`, `~`, and `-`. An omitted body, `{}`, and `{"inputs":{}}` are equivalent. For parameterized workflows, reuse the same explicitly supplied values with the original key. Object key order has no effect. Changing a value or explicitly supplying a previously omitted default returns `409`. Query parameters have no effect. Check current execution status using `GET /executions/{executionId}`. Use a fresh key to intentionally run a workflow again.

### Workflow changes and run inputs

The editor previews added and removed steps, configuration changes, dependency changes, trigger settings, and layout changes. For API edits, copy `revision` from `GET /workflows/{id}` to `If-Workflow-Revision` on `PUT /workflows/{id}`. A stale revision returns `412`. Copy your draft before reloading. Existing callers can omit the header for an unconditional edit. See the [OpenAPI contract](Orqestra/docs/openapi.json).

The **Prepare a report request** template demonstrates a manual workflow with typed inputs. The trigger accepts `{"inputs":{"region":"west","days":7}}`. The CLI accepts the inner object as a local JSON file with `orqestra workflow run 42 --inputs inputs.json --key <request-key>`. Supply non-secret values because accepted inputs and the reader step's output persist with the execution. See the [workflow tutorial](DEVELOPMENT.md).

PostgreSQL retains accepted receipts without automatic expiration, including after workflow deletion. A replay can therefore return an execution ID whose details have been deleted. Unsuccessful validation, authorization, workflow lookup, or an uncommitted transaction does not reserve a key. Store the key before sending the request and reuse it after a lost response or timeout. The key is scoped to the authenticated user and this API operation, and should contain no credentials or personal data. This feature governs inbound API acceptance. BullMQ delivery identity and downstream HTTP replay have separate guarantees.

## API rate limits

| Policy | Default | Counter scope |
|---|---:|---|
| `IP` | 120/min | Socket IP across general API requests |
| `USER` | 240/min | Authenticated user across protected routes |
| `LOGIN_IP` | 5/min | Socket IP before login body processing |
| `LOGIN_ACCOUNT` | 5/min | Normalized login email across IPs, even for unknown accounts |
| `SIGNUP_IP` | 5/hour | Socket IP |
| `WORKFLOW_READ` | 120/min | User across workflow reads |
| `WORKFLOW_WRITE` | 30/min | User across workflow creation, updates, imports and deletion |
| `TRIGGER_REQUEST` | 60/min | User across trigger requests, including receipt replays |
| `TRIGGER_ADMISSION` | 20/min | User across new manual executions |
| `EXECUTION_READ` | 120/min | User across execution status reads |
| `HEALTH` | 60/min | Socket IP per API process |

Set `API_RATE_<POLICY>_MAX` and `API_RATE_<POLICY>_WINDOW_MS` for each override. Use counts from 1 to 100,000 and windows from 1,000 to 86,400,000 milliseconds. Keep settings consistent across instances. Windows begin on the first counted request for a key and expire in Redis. Rejected requests do not extend the window.

The response reports `RateLimit-Limit`, `RateLimit-Remaining`, and `RateLimit-Reset` for the last evaluated policy or the policy that blocked the request. Reset is in seconds. A `429` includes `Retry-After` in seconds. An accepted receipt replay uses request budgets and leaves the new-execution allowance unchanged. Retry with the same `Idempotency-Key` after a `429`, `503`, timeout, or lost response. The 60-request budget leaves room to retry while the separate 20-admission budget limits new work.

The API returns `503` with `Retry-After` when it cannot enforce a Redis-backed policy. No new execution is accepted on that path. `/health` stays independent of the Redis counters and reports `rate_limit_redis` as `available` or `unavailable`. Its per-process counter keeps diagnostics usable during an outage. Static bundled assets use a separate per-process, per-IP counter of 180 requests per minute by default. Forwarded IP headers are ignored in the current deployment. See [proxy and operations guidance](OPERATIONS.md#phase-75-api-rate-limiting).

## Operations and recovery

`GET /live` reports API liveness. `GET /ready` checks PostgreSQL and Redis and returns `503` if either is unavailable. `/health` retains the existing API liveness and rate-limit Redis diagnostic.

Supply a separate 64-character lowercase hexadecimal `OPS_TOKEN` to enable bearer-protected `/ops/status`, `/ops/metrics`, `/ops/executions?after=0`, and `/ops/executions/{id}`. Metrics can be scraped by Prometheus and are useful directly over loopback. They include request latency, rejections, queue counts, execution outcomes, outbox and DLQ state, and service heartbeats. Operational responses omit workflow inputs, checkpoint outputs, credentials, and raw queue payloads.

`OPS_RECOVERY_ENABLED=true` additionally enables `POST /ops/executions/{id}/reconcile`. It can record an eligible, confirmed infrastructure failure using the existing reconciler. Inspect the execution first. This operation never starts an execution or replays an external action. [Operation and evidence handling](OPERATIONS.md#phase-76-monitoring-and-recovery)

## ✨ Vision
A self-hostable, developer-first automation engine.

## 🏗️ Status
All nine roadmap phases are complete. The recovered host runs `1.0.0-rc.11` on loopback with cron paused and authenticated PostgreSQL and Redis connections. The public site serves the signed-out playground and developer documentation. The private workspace shows execution quotas, branch decisions and bounded webhook diagnostics. [Orqestra website](https://orqestra-engine.vercel.app/) · [Verified release](OPERATIONS.md#verified-100-rc11-cutover) · [Development roadmap](DEVELOPMENT_ROADMAP.md)

The rc.11 workspace adds browser session controls and opt-in execution alerts. Use Settings to revoke provider browser sessions or configure a Slack or Discord destination with an encrypted credential reference. Your operator must enable outbound origins and execution alerts first. [Local service management](OPERATIONS.md#rc11-local-service-management) · [Integration setup](INTEGRATIONS.md)

GitHub and Google sign-in are opt-in for configured installations and remain disabled on the recovered host. Hosted orchestration and public registration remain unavailable. [OAuth configuration](OAUTH.md) · [Performance measurements](BENCHMARK.md)
