# Hosted staging

Use a fresh, private PostgreSQL 16 database and an authenticated Redis 7 instance with persistent storage. Install the same verified archive on the host for the API, worker, dispatcher, scheduler and DLQ consumer. The supplied Linux systemd unit supervises those roles. Put TLS at a reverse proxy on that host and start with an IP allowlist or private VPN. Let the proxy reach only the loopback API. Keep Redis, PostgreSQL, worker health and scheduler health private. Exclude `/ops/*` from edge routing and verify that it returns 404 from outside.

Apply migrations with a separate owner connection, then apply `DEPLOYMENT.sql` to the staging runtime role. Use unique credentials and a separate Redis queue namespace. Keep the protected env files outside the archive. Use synthetic data and an operator-provisioned account. On the fresh staging database, bootstrap the account through the documented closed-loopback procedure before enabling hosted-staging mode or attaching ingress. [Install](INSTALL.md) · [Production runbook](PRODUCTION.md)

```dotenv
ORQESTRA_PROFILE=production
ORQESTRA_HOSTED_STAGING=true
API_SIGNUP_ENABLED=false
SCHEDULER_ENABLED=false
OPS_RECOVERY_ENABLED=false
DASHBOARD_ENABLED=true
EXECUTION_DAILY_QUOTA=25
HTTP_ALLOWED_ORIGINS=
```

Set the same quota on every role. The quota admits new executions per authenticated owner per UTC day. Scheduled occurrences that reach the cap advance to their next schedule without an execution; the last successful admission timestamp stays unchanged. Manual requests return 429. Retries of previously accepted keys return their original receipt, subject to request rate limits. Deletion cannot refund admission. The quota tracks admissions from the time it is enabled. Plan operator retention for expired daily rows before a public rollout and only prune closed periods.

From the extracted package, verify `npm run preflight`, readiness and all five service processes. Use two synthetic users to prove that workflow reads, revision reads and execution details are isolated. Import the paid-order example, dispatch it through the SDK, replay the same event and inspect the checkpoints. Exercise database and queue restores before extending access. The static public playground stays separate and needs no account.

## Public-access gates

1. Verify OAuth with real GitHub and Google provider applications, explicit account linking, protected callbacks and revocable sessions. Keep signup disabled until isolation and abuse tests pass.
2. Add revocable, expiring service keys with workflow scopes. Route webhooks through bounded admission with provider signatures and durable deduplication. Never put a user session credential in a webhook URL.
3. Add encrypted credential storage, destination-scoped injection, key rotation and redaction tests. Limit execution concurrency, storage and outbound requests per workspace. Keep external actions denied in staging until approved.
4. Rehearse worker crashes, retries, backup restoration, tenant escapes and sustained abuse on synthetic data. Enable public access only after those checks and an operating budget.

## Product and hosting choices

- Trigger.dev gives developers code-native tasks, versioned deployments and deep run traces. Orqestra can reduce setup for existing services by accepting reviewable YAML and a narrow trigger API without asking owners to port task code. [Trigger.dev workflow](https://trigger.dev/docs/how-it-works)
- Inngest separates event and signing keys and supports execution limits keyed to a customer. Orqestra can offer a smaller deployment and a direct path from an application outbox event to a saved revision, receipt and persisted checkpoints. [Inngest access model](https://www.inngest.com/docs/platform-and-operations/keys-and-access) · [Self-hosting](https://www.inngest.com/docs/platform-and-operations/self-host-inngest)
- n8n offers a broad visual integration catalog. Focus Orqestra on definitions that can be reviewed in Git, predictable retry semantics and a small set of well-documented service integrations. [n8n queue deployment](https://docs.n8n.io/hosting/scaling/queue-mode/)

Render's free PostgreSQL expires after 30 days and the free tier cannot supervise the background roles. Oracle Always Free can fit a staging instance if an eligible account and durable capacity are available. No such capacity is authorized here. The existing Vercel Hobby site serves only the public frontend. The persistent runtime needs a separate host and backup budget. [Render free limits](https://render.com/docs/free) · [Oracle free capacity](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm) · [Hosting cost estimates](HOSTING.md)
