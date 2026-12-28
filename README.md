# Orqestra 🚀

Orqestra is a developer automation control plane that unifies CI/CD, cron jobs, and backend workflows into one system.

It enables developers to define, trigger, and manage workflows using APIs, webhooks, or schedules, with reliable execution using queues and workers.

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

Keys are case-sensitive and allow 1–128 characters from `A–Z`, `a–z`, `0–9`, `.`, `_`, `~`, and `-`. A keyed trigger accepts no input. An omitted body and an empty JSON object are equivalent. Query parameters have no effect. Check current execution status using `GET /executions/{executionId}`. Use a fresh key to intentionally run a workflow again.

PostgreSQL retains accepted receipts without automatic expiration, including after workflow deletion. A replay can therefore return an execution ID whose details have been deleted. Unsuccessful validation, authorization, workflow lookup, or an uncommitted transaction does not reserve a key. Store the key before sending the request and reuse it after a lost response or timeout. The key is scoped to the authenticated user and this API operation, and should contain no credentials or personal data. This feature governs inbound API acceptance. BullMQ delivery identity and downstream HTTP replay have separate guarantees.

## ✨ Vision
A self-hostable, developer-first automation engine.

## 🏗️ Status
🚧 Initial setup
