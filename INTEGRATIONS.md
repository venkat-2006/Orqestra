# Integrate an application with Orqestra

## First workflow

Start a private instance following [INSTALL.md](INSTALL.md), then sign in to your authorized workspace. The example route accepts an order ID and a total in cents. It runs only local actions and demonstrates a persisted decision, skipped path and join. Import it once with the CLI.

```sh
orqestra auth login you@example.test
orqestra workflow import examples/order-routing.yaml
orqestra api-key create <workflow-id> order-service --scopes execution:trigger,execution:read --days 30
```

In the dashboard, use **Settings → Developer API keys** to create, inspect or revoke a key. Store the bearer value immediately in the calling service's secret store. API key IDs, names, scopes, expiry and approximate last use are available later. The API never returns the key again. Retrying a lost creation response creates another key, so inspect inventory and revoke the unknown key first.

Keys expire after 1–90 days and are restricted to one workflow. The scopes are `workflow:read`, `execution:trigger` and `execution:read`. List routes, workflow edits, revisions, credential management and key administration require a user session. Revocation prevents new authentication. Requests already authorized may finish. Existing user and admission rate limits still apply. The CLI can use a machine key supplied as `ORQESTRA_TOKEN` for the allowed operations.

## Node.js and Express applications

Install the bundled SDK in your application from the verified archive with `npm install /path/to/package/sdk`. Supply `ORQESTRA_URL`, `ORQESTRA_API_KEY` and `ORQESTRA_WORKFLOW_ID` through your private environment. Call this function from a trusted order-event consumer after the application commits the order. Pass the same durable event ID and payload on every retry.

```js
const { OrqestraClient } = require('@orqestra/sdk');

const engine = new OrqestraClient({
  origin: process.env.ORQESTRA_URL,
  apiKey: process.env.ORQESTRA_API_KEY
});

async function onOrderPaid(order) {
  const receipt = await engine.triggerWorkflow(process.env.ORQESTRA_WORKFLOW_ID, {
    idempotencyKey: 'order-paid-' + order.eventId,
    inputs: { order_id: order.id, amount_cents: order.totalCents }
  });
  return receipt.execution_id;
}

module.exports = { onOrderPaid };
```

An existing Express application can call this function after its normal authentication and event validation. Put it behind an existing durable event consumer when the application must retry a lost response. Treat HTTP 409 as an event identity conflict, honor `Retry-After` for 429 and 503, and use `engine.getExecution(executionId)` to inspect the persisted branch and result. Keep payment details out of workflow inputs.

### Send a signed event without a user session

Enable webhook delivery only on authorized private ingress. Provision the signing secret with the workflow editor or `orqestra webhook rotate <workflow-id>`. The same command rotates a secret without changing its endpoint or delivery receipts. Preview configuration with `orqestra webhook inspect <workflow-id>`. Revoke with `orqestra webhook revoke <workflow-id>`.

```js
const { createHmac } = require('node:crypto');

async function deliverOrder(order) {
  const endpoint = new URL('/hooks/' + process.env.ORQESTRA_HOOK_ID, process.env.ORQESTRA_URL);
  if (endpoint.protocol !== 'https:' &&
      !(endpoint.protocol === 'http:' && endpoint.hostname === '127.0.0.1')) {
    throw new Error('Use HTTPS or a local loopback instance');
  }
  const delivery = 'order-paid-' + order.eventId;
  const timestamp = String(Math.floor(Date.now() / 1000));
  const body = JSON.stringify({ inputs: { order_id: order.id, amount_cents: order.totalCents } });
  const hash = createHmac('sha256', process.env.ORQESTRA_WEBHOOK_SECRET)
    .update('v1\n' + timestamp + '\n' + delivery + '\n').update(body).digest('hex');
  const response = await fetch(endpoint, {
    method: 'POST', body, redirect: 'error', signal: AbortSignal.timeout(10000),
    headers: {
      'Content-Type': 'application/json',
      'X-Orqestra-Timestamp': timestamp,
      'X-Orqestra-Delivery': delivery,
      'X-Orqestra-Signature': 'v1=' + hash
    }
  });
  if (!response.ok) throw new Error('Webhook delivery returned HTTP ' + response.status);
  return (await response.json()).execution_id;
}
```

Use a stable delivery identity of 1–128 characters from `A–Z a–z 0–9 . _ ~ -`. Sign every attempt with a current timestamp. The server accepts a ±300-second clock skew and JSON bodies up to 16 KiB. The only supported request body field is `inputs`. Retrying the same delivery and typed inputs returns the same execution across API processes, restarts and key rotations. Reusing it with changed inputs returns 409. The same database transaction applies quota, writes the receipt, snapshots the workflow and records the outbox intent. Retain receipts to prevent re-admission. For GitHub events, verify the provider's own signature in your application, map required fields and use its delivery ID as your stable input to the SDK or this adapter. Orqestra does not accept GitHub's native webhook envelope directly.

## Conditional execution

A `branch` action reads one successful dependency. Omit `condition.field` to inspect the entire output, or specify one exact top-level property. The operators are `equals`, `not-equals`, `greater-than`, `less-than`, `is-true`, `is-false`, `is-null`, `exists` and `contains`. Comparison does not coerce types. A missing field differs from null. Array membership compares scalar values, and string membership uses a case-sensitive substring.

A guarded step lists the branch as a direct dependency and sets `when: { branch: step-id, path: then }` or `else`. An unselected path records a skipped checkpoint and propagates through ordinary dependencies. A step with `join: any-selected` waits for all predecessors to become terminal, requires at least one successful selected predecessor and receives only successful outputs. Real failures still block dependent joins. Checkpoints store the branch decision and skip reason. Recovery reuses a recorded decision. A crash before recording it can recompute the same decision from immutable upstream outputs.

## Credentials and service calls

Use **Settings → Workflow credentials** or `orqestra credential set <name> <origin>` with an allowed HTTPS origin. Store the master key outside Git and PostgreSQL, and load it into the API and worker from a protected service environment. The CLI accepts bearer values through a hidden prompt or stdin. Each encrypted credential is owner-scoped and tied to one origin. The HTTP step's credential selector stores only the ID and exact version in the workflow and execution snapshot.

Credentialed requests preserve the HTTPS origin allowlist, DNS address safeguards, no-redirect policy and request bounds. They persist the HTTP status only so reflected credentials cannot appear in a response checkpoint. They are not eligible for automatic replay after a request may have been sent. Replacement increments the version and invalidates old references for future resolution. Update and save a new workflow revision before using the replacement. Treat a request already in flight when a credential changes as potentially sent. Use a separate origin and credential for each service trust boundary.

The order-routing example is exercised with disposable PostgreSQL, Redis and real workers. The generic outbound transport is tested with a controlled fixture. Sending notifications to live Slack or Discord workspaces or processing provider-hosted events requires authorized endpoint and credential tests. For a read-only health check, import **Scheduled health check**, review its allowlisted HTTPS destination and enable its schedule explicitly on a private test instance.

## Provider examples

The packaged GitHub issue adapter verifies the exact request bytes before JSON parsing, checks one configured repository ID and accepts opened, reopened and closed issues. It only forwards the issue number and action. A digest of the signed body provides a stable event identity even when an unsigned delivery header changes.

Use this adapter in an existing Express 5 service. Mount the handler before JSON middleware for that path. Provision a workflow-scoped API key with execution trigger permission and use the positive workflow ID returned by import.

```js
const express = require('express');
const { OrqestraClient } = require('@orqestra/sdk');
const { createIssueReceiver } = require('./github-issues.cjs');

const app = express();
const client = new OrqestraClient({
  origin: process.env.ORQESTRA_URL, apiKey: process.env.ORQESTRA_API_KEY
});
const receive = createIssueReceiver({
  client, workflowId: Number(process.env.ORQESTRA_WORKFLOW_ID),
  repositoryId: Number(process.env.GITHUB_REPOSITORY_ID), secret: process.env.GITHUB_WEBHOOK_SECRET
});
app.post('/github/issues', express.raw({ type: 'application/json', limit: '64kb' }), async (req, res) => {
  try {
    const result = await receive(req.body, req.headers);
    if (result.status === 202) return res.status(202).json({ execution_id: result.execution_id });
    return res.sendStatus(result.status);
  } catch (error) {
    if (error.status === 429 && error.retryAfterSeconds) res.set('Retry-After', String(error.retryAfterSeconds));
    return res.sendStatus(error.status === 429 ? 429 : 503);
  }
});
app.listen(8080, '127.0.0.1');
```

Route only your authorized Express service through its own secure ingress. Configure GitHub to send JSON issue events. For workloads that require redelivery, queue the authenticated event in your application or use GitHub's supported redelivery mechanism. If the request times out after acceptance, resend the original bytes.

For Slack, import the Slack notification, allowlist `https://slack.com`, and replace the fixture channel and credential reference with a bot credential granted `chat:write` and invited to the target channel. For Discord, allowlist `https://discord.com`, save only the webhook token in the vault, and replace the sample webhook ID in the URL with the public ID portion. Do not paste the complete Discord URL into the workflow. The worker appends the secret only for the outbound request. Both providers use bounded messages, no automatic mentions or unfurls, status-only checkpoints and no automatic replay once an outcome may be uncertain. The fixtures cover the contracts without contacting provider accounts. [GitHub signing](https://docs.github.com/en/webhooks/using-webhooks/validating-webhook-deliveries) · [Slack chat.postMessage](https://docs.slack.dev/reference/methods/chat.postMessage/) · [Discord webhook resource](https://docs.discord.com/developers/resources/webhook)

The dashboard's **Signed webhook** panel shows bounded delivery outcomes and links accepted deliveries to executions. The panel never displays raw requests or signatures. Signed duplicates and conflicts remain distinguishable, and no diagnostic action replays an event.

## Check definitions in Git

```sh
orqestra workflow check examples/github-issue-checkpoint.yaml
orqestra workflow diff previous.yaml next.yaml
orqestra workflow edit 42 next.yaml --revision <current-saved-revision>
```

CI can run the offline check before reviewing a definition. The explicit edit command uses existing optimistic concurrency and immutable revisions. A stale revision returns HTTP 412. Exports use stable object-key ordering and preserve step order.
# Execution failure alerts

Enable `EXECUTION_ALERTS_ENABLED=true` for the API and dispatcher and set `ALERT_DASHBOARD_ORIGIN` to the private dashboard's HTTPS origin (or exact local loopback origin). Add only the agreed provider origin to `HTTP_ALLOWED_ORIGINS`. The hosted staging safety profile disables workflow outbound actions and therefore also blocks these alert destinations. Review that gate before enabling either capability on a hosted instance.

Create a Slack bot credential for `https://slack.com` or a Discord webhook credential for `https://discord.com`. For Slack, grant the bot the smallest usable message scope and invite it to the destination channel. For Discord, enter only the public webhook ID in Settings and store the separately obtained webhook token in the vault. In **Settings → Execution alerts**, choose a destination and the versioned credential. Changes take effect for future failures. Updating a vault credential requires selecting the new version before delivery can use it.

One delivery record per managed failed execution prevents duplicate notification by competing dispatchers. Alerts carry execution and workflow IDs, a short fixed summary and a dashboard link. Each owner can send at most once per minute. A provider HTTP 429 can be retried after at least one minute, respecting longer retry delays up to one hour and allowing at most three attempts. A timeout, uncertain upstream result or abandoned send is recorded as `uncertain` and is never retried automatically. A changed preference or unavailable credential cancels pending sends. An already in-flight request can still finish after a settings change. The dashboard shows the latest 25 records for the owner. Discovery and pending delivery expire after 24 hours, and terminal records expire after 30 days. Alert outcomes never change workflow outcomes.
