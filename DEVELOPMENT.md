# Developer guide

## Integrate an application event

Import `examples/order-workflow.yaml` once using the CLI, and save the returned workflow ID in your application configuration. Install the SDK from the extracted release into an existing Node.js application with `npm install /path/to/package/sdk`. Use a test account on an isolated Orqestra instance, then provide its session JWT through your server's secret store.

```js
import { OrqestraClient } from '@orqestra/sdk';

const client = new OrqestraClient({
  origin: process.env.ORQESTRA_API_ORIGIN,
  token: process.env.ORQESTRA_SESSION_TOKEN
});
const workflowId = process.env.ORDER_WORKFLOW_ID;

// Run this in the consumer of your application's persisted order outbox.
export async function handlePaidOrder(event) {
  const receipt = await client.triggerWorkflow(workflowId, {
    idempotencyKey: `paid-order-${event.id}`,
    inputs: { order_id: event.orderId, total_cents: event.totalCents }
  });
  return receipt.execution_id;
}
```

Use a stable application event ID that fits the API's key rules. Persist the returned execution ID before acknowledging the input event. If the response was lost, send the same key and input fields. Check status with `client.getExecution(executionId)` or open the execution in the dashboard and inspect the `reporting-record` checkpoint. The example transforms a real run's typed inputs without contacting a third-party service. [Hosted staging](HOSTED_STAGING.md)

## Workflow revisions

Use `orqestra workflow revisions <id>` to list saved definitions and `orqestra workflow compare <id> <older> <newer>` for structured comparison. To restore a revision, read the current token through `orqestra workflow inspect <id>` and pass it to `orqestra workflow restore <id> <number> --revision <token>`. The same flow is available in the editor and through the OpenAPI contract.

Creation, editing and restoration append a revision with the workflow write. Unchanged edits do not add entries. Conditional writes bind the token to the current revision number, so restoring identical content does not make a stale token valid. A migration baseline captures what exists at cutover. Older executions retain their original snapshots and have no inferred revision number. Workflow deletion follows the existing execution safety checks and also removes its revisions. No scheduled retention prunes this history.

Use Node.js 22.13 or newer, PostgreSQL 16, and Redis 7. The recovered Windows setup uses the existing native PostgreSQL service and WSL Ubuntu Redis. The backend, dashboard and CLI share one CommonJS package and one lockfile.

## Run locally

From the repository root:

~~~powershell
Set-Location Orqestra
npm.cmd ci
Copy-Item .env.example .env
~~~

Copy the example only for a fresh setup. Fill in the PostgreSQL connection and a unique JWT secret in the private local configuration. Keep the Redis namespace consistent between the API and background processes. Keep the scheduler paused during development around recovered data. Follow the database and process instructions in [OPERATIONS.md](OPERATIONS.md). Application startup leaves the schema alone.

Run the backend and background services according to the runbook. For frontend development, use another terminal:

~~~powershell
npm.cmd run web:dev
~~~

Open [the Vite site](http://127.0.0.1:5173/) or [workspace](http://127.0.0.1:5173/dashboard/). Vite proxies the application API on loopback. Set ORQESTRA_DEV_API to a different developer API origin if necessary. Use npm run web:build and DASHBOARD_ENABLED=true to serve the public and authenticated pages on the API origin. Configure ORQESTRA_PUBLIC_ORIGIN at build time only when the actual HTTPS origin is known and approved. This generates canonical URLs and a public sitemap.

## CLI

Use npm.cmd run cli -- from the package directory or install the package binary locally with npm link and use orqestra. The default origin is http://127.0.0.1:3001. Use --api or ORQESTRA_API_URL to select another server. Remote origins require HTTPS. The CLI refuses redirects when sending credentials.

~~~powershell
npm.cmd run cli -- auth login you@example.test
npm.cmd run cli -- auth status
npm.cmd run cli -- workflow validate examples/log-workflow.yaml
npm.cmd run cli -- workflow import examples/log-workflow.yaml
npm.cmd run cli -- --json workflow list
npm.cmd run cli -- workflow inspect 42
npm.cmd run cli -- workflow run 42 --key ([guid]::NewGuid().ToString())
npm.cmd run cli -- execution history --workflow 42 --limit 10
npm.cmd run cli -- execution status 100
npm.cmd run cli -- execution logs 100
npm.cmd run cli -- workflow export 42 --format yaml
npm.cmd run cli -- workflow edit 42 examples/log-workflow.yaml
npm.cmd run cli -- health
npm.cmd run cli -- auth logout
~~~

Replace the example IDs with IDs returned by the API. workflow create and workflow import both create a workflow from a document. workflow delete <id> --yes deletes the selected workflow and its execution history and is unavailable if it has unfinished executions. workflow run prints the request key to standard error before sending. Use that same key after an ambiguous response. A separate intended run gets a fresh key. execution logs reads saved step outputs and error summaries. It does not stream process logs.

The CLI stores per-origin sessions using Windows DPAPI under the current Windows user. Input passwords are read from a hidden prompt or standard input. Supply ORQESTRA_TOKEN via your secret manager for non-Windows or scripted access. Logout removes the saved session and reports if an environment override remains. Never pass real credentials as command arguments. ops status, ops metrics, ops unresolved, and ops execution <id> require OPS_TOKEN in the private process environment. Standard output contains the requested data. --json emits parseable responses, while YAML exports and Prometheus output remain in their native formats. Exit codes are 0 for success, 1 for other failures, 2 for invalid CLI usage, 3 for auth, 4 for not found, and 5 for throttling, an explicit dependency outage or a timeout.

## Portable definitions

A document uses apiVersion orqestra/v1, kind Workflow, and one spec containing name, trigger_type, config.steps, and cron_expression and schedule_enabled for cron workflows. Files can be JSON or YAML up to 256 KiB. YAML aliases, duplicate mapping keys and custom tags are rejected. Exports omit ownership, timestamps and execution history. Treat exports as sensitive configuration. For a paused import, set schedule_enabled to false. The scheduler process must also be enabled for any cron to run. Private signed webhook intake is available for configured manual workflows when explicitly enabled. Legacy webhook trigger definitions are not a substitute for configuring private delivery. See [Integrations](INTEGRATIONS.md) for the current delivery contract.

Use the [manual log example](Orqestra/examples/log-workflow.yaml) or [paused graph template](Orqestra/examples/paused-schedule.yaml). The dashboard checks graph structure while editing, and the backend checks graph structure, action configuration and cron expressions. Step IDs are unique, dependencies must exist, and cycles are rejected. Editing a workflow affects new acceptances. Existing executions retain their original workflow snapshots.

[OpenAPI specification](Orqestra/docs/openapi.json) is available from GET /openapi.json. [Rate limits and request semantics](README.md#api-rate-limits)

## Register a trusted action

Add a reviewed module and register it explicitly in [trustedActions.js](Orqestra/src/engine/trustedActions.js).

~~~javascript
module.exports = function registerTrustedActions(register) {
  register('uppercase', {
    validate(step) {
      if (typeof step.text !== 'string') throw new Error('Expected text');
    },
    execute(step, { signal }) {
      signal.throwIfAborted();
      return { value: step.text.toUpperCase() };
    },
    timeoutMs: 1000
  });
};
~~~

The registry accepts deterministic, side-effect-free local handlers only. A validator runs at authoring time and again before a registered local handler runs. The execution context contains an AbortSignal and cloned outputs keyed by direct dependency ID. The handler must honor cancellation. The timeout bounds the caller’s wait and cannot preempt synchronous execution. Return a JSON-serializable value no larger than one MiB. Raw exceptions are sanitized at the worker boundary. Retry timing and durable attempt limits follow the existing engine policy. A worker may rerun a local handler after interruption, so custom handlers must avoid network, filesystem writes, shell execution and other external effects.

Use HTTP for network actions. The existing allowlist, DNS checks, deadlines and persisted replay contracts still apply. Trusted local registration cannot opt into HTTP replay. Legacy slow and unstable actions remain available to existing snapshots and are omitted from the authoring catalog. The collect action returns direct dependency outputs without making external calls. Keep existing action type semantics stable while snapshots can reference them. Register a new type for incompatible changes.

## Verify changes

To reproduce the rc.4 landing comparison, extract the approved rc.3 archive outside the package, build rc.4 with `npm run web:build`, and run `npm run perf:compare -- <rc3-package>/dist/dashboard`. The comparison uses one loopback server, three fresh-profile Lighthouse runs per version and alternating order. Reports and browser traces stay in `.previews/rc4-performance/`.

From the package directory:

~~~powershell
$env:TEST_PG_BIN = 'C:/Program Files/PostgreSQL/16/bin'
$env:TEST_REDIS_WSL_DISTRO = 'Ubuntu'
npm.cmd test
npm.cmd run test:integration
npm.cmd run lint
npm.cmd run web:build
npx.cmd playwright install chromium
npm.cmd run test:browser
~~~

The browser test serves the production build and uses disposable PostgreSQL, Redis and application processes. It exercises registration, visual DAG edits, cycle rejection, execution, and protected diagnostics. Never point the test harness at the recovered environment. The deployment smoke is a separate step in the operations runbook.

Run `npm run typecheck` for the typed graph and simulation UI. The browser suite checks public route isolation, responsive landing widths and axe checks on the landing page. With Chromium installed, set `ORQESTRA_PREVIEWS` to a private output folder when collecting screenshots. After a production build, `npm run test:lighthouse` writes a local landing-page audit under `.previews/`.

For `1.0.0-rc.2`, Chromium covered landing widths from 320 to 2,560 pixels and graph fitting after viewport changes. The dark landing page had zero axe WCAG 2.1 AA violations. An unloaded Windows run of Lighthouse 13.9.1 using its simulated mobile profile scored 100 for performance, accessibility, best practices and SEO. It reported 0.92 seconds LCP, 0.003 CLS and 1 millisecond TBT. These lab results measure the landing route on loopback. The initial shared JavaScript was about 77 kB gzip, and the roughly 86 kB gzip canvas library loads on graph routes. Browser automation currently covers Chromium.

Canvas positions persist with the saved owner-scoped workflow as optional bounded `config.editor_layout` coordinates. Portable workflow definitions include these coordinates when present. New execution snapshots omit the layout. Older workflows fall back to automatic positioning. The public playground resets its simulations and receipts when reloaded. Its HTTP examples use fixtures. An actual HTTP action still requires an allowed destination and an explicit replay contract where applicable.

The interactive REST reference at `/docs/api/` loads Scalar on demand and reads the contract from `/openapi.json`. Requests are confined to the current origin. Use the user JWT for owned resources and the separate operator capability for operations. The reference asks before a mutation and does not persist those credentials.

In the editor, choose JSON or YAML, select **Edit definition**, and validate and apply the document. This updates the in-memory editor only. **Save workflow** persists the definition and its optional layout. Use **Run saved workflow** for a separate explicit execution. The select-fields action requires one dependency and between 1 and 20 unique top-level names. It returns `values` and `missing`; a non-object input returns every requested name as missing.

Run `npm run syntax`, `npm run release:pack` after the dashboard build, and `npm run test:release` to verify a freshly extracted runtime installation. The release verifies real database grants and uses only disposable services. Run `npm run benchmark` for the bounded synthetic measurements. [Benchmark and interpretation](BENCHMARK.md)

For automated clean-room onboarding, set `ORQESTRA_TESTER_ZIP` to the absolute path of the private evaluation ZIP, then run `npm run test:integration -- onboarding`. The test uses Chromium, PostgreSQL client tools and disposable PostgreSQL and Redis. It verifies the Windows and Linux installer journey independently of the recovered installation. Set `ORQESTRA_TEST_SOAK_MINUTES=30` in the same development shell before running `npm run benchmark` for a sustained two-jobs-per-five-second profile with queue, CPU, RSS and persistence samples. Clear that variable to return to the short benchmark.

## Review and protect workflow edits

In an existing workflow select **Review changes** after editing. The review shows affected step IDs and dependency changes without printing raw action configuration. Canvas positions are marked as editor-only. The dashboard sends the current definition token on save. If it receives `412`, keep a copy of your draft and compare it with the latest saved workflow in another tab.

`orqestra workflow inspect 42 --json` shows `revision`. Pass that value to `orqestra workflow edit 42 report.yaml --revision <revision>`. Scheduler progress does not invalidate an editing token. Tokens identify editable content and are reusable when the same definition returns. They do not record previous definitions or establish a revision timeline.

## Build a parameterized manual workflow

Import **Prepare a report request**, or start from this portable definition:

```yaml
apiVersion: orqestra/v1
kind: Workflow
spec:
  name: Prepare a report request
  trigger_type: manual
  config:
    inputs:
      - {name: region, type: string, required: true}
      - {name: days, type: integer, default: 7}
    steps:
      - {id: parameters, type: workflow-inputs}
      - id: report-request
        type: select-fields
        depends_on: [parameters]
        fields: [region, days]
```

In the editor, open **Input definitions** to add fields, provide a description of up to 180 characters, select a type, and choose required or default values. The first field creates an input-reader root step if one does not exist. A `select-fields` step offers named field suggestions when its single direct dependency is the input reader. Save, choose **Run saved workflow**, enter a region, and submit. The `parameters` checkpoint returns the accepted key-value object, and `report-request` shows `values` and `missing`. In the API, send `{"inputs":{"region":"west"}}`. In the CLI, put the inner JSON object in a file and pass it to `workflow run --inputs`.

Declare 1–16 unique input names with lowercase letters, digits and underscores, starting with a letter, up to 32 characters. Use a string of up to 1,024 characters, a safe JSON integer, or a boolean. A matching default supplies an omitted value. An optional field without a default is absent from the output. Unknown inputs, missing required inputs, and wrong types return `400` before recording an execution. The root input reader takes no dependencies and a workflow may declare only one. Other steps can consume its output through explicitly declared DAG dependencies. Inputs are non-secret and are stored as part of normal execution history. The playbook for secret handling still applies to definitions, outputs and logs.

The isolated browser suite can run against `firefox` or `webkit` with `ORQESTRA_TEST_BROWSER` after installing the corresponding official Playwright browser and OS dependencies. It exercises the same production dashboard, public routes, Scalar reference and isolated data flow as Chromium. Chromium separately checks programmatic clipboard readback.
# Workflow synchronization

Store an exported definition in Git and run `orqestra workflow check workflow.yaml` in CI. Use `orqestra workflow export 42 --format yaml` for a stable export and `orqestra workflow diff before.yaml after.yaml` for local structural comparison. These checks need no GitHub credentials.

Preview with `orqestra workflow sync 42 workflow.yaml`. Pass the reviewed revision with `--apply --revision <token>` to apply a non-destructive update. A newer revision invalidates the token. An equivalent definition leaves history unchanged. Sync refuses step removals and trigger or schedule changes. Make those edits explicitly with revision protection. [Developer starters](Orqestra/examples/starters/README.md)
