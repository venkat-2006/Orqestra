# Orqestra SDK

This Node.js client is included in the Orqestra release archive. Install it from the extracted archive in your application with `npm install /path/to/package/sdk`. The package provides JavaScript and TypeScript support.

```js
import { OrqestraClient } from '@orqestra/sdk';

const client = new OrqestraClient({
  origin: process.env.ORQESTRA_API_ORIGIN,
  apiKey: process.env.ORQESTRA_API_KEY
});
const receipt = await client.triggerWorkflow(42, {
  idempotencyKey: 'order-paid-1204',
  inputs: { order_id: '1204', total_cents: 2599 }
});
const detail = await client.getExecution(receipt.execution_id);
console.log(detail.execution.status);
```

Run this in a server process. Use an HTTPS origin for remote installations and keep credentials in the host secret store. Use a workflow-scoped API key with `execution:trigger` and `execution:read` for this example. For owner-authorized imports or updates, supply a user session JWT through `token` instead. The client uses a bounded request timeout, rejects redirects and never retries a request on its own. Persist the idempotency key with the originating event. If acceptance is uncertain, repeat the original request with the same key and inputs. After acceptance, poll execution details with a bounded interval and honor rate-limit responses. Keep imports and workflow changes separate from event delivery.
# Wait for a durable result

Use `client.waitForExecution(receipt.execution_id, { deadlineMs: 45000, signal })` to poll the existing execution. The method stops on either terminal status, keeps the original execution ID and never resubmits the trigger. It propagates API errors, including 429 with Retry-After, and supports cancellation. If the wait expires, keep your receipt and resume reads later. [TypeScript starter](../examples/starters/wait-for-run.ts)
