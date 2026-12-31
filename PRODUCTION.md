# Production deployment

The rc.7 database migration captures a labeled baseline from each current workflow. The runtime needs SELECT and INSERT on the revision table. Apply the deployment grants from the separate owner or migration role, and freeze workflow writes if temporarily returning to a runtime that predates revision recording. [Cutover requirements](OPERATIONS.md#100-rc7-cutover-requirements)

The hosted orchestration runtime needs an always-on supervisor for all five roles and private, authenticated PostgreSQL and Redis. Use the supplied Linux `systemd` unit and release archive, with separate migration credentials, HTTPS at the proxy, and signup and cron disabled. The public Pages build requires no application secrets. [Hosting decisions and public artifact](HOSTING.md)

Use the versioned archive according to [INSTALL.md](INSTALL.md). Orqestra runs a Fastify API with a same-origin dashboard, an execution worker, a transactional outbox dispatcher with reconciliation, a DLQ consumer and a cron scheduler. PostgreSQL owns workflows, snapshots, checkpoints, receipts and durable execution state. Redis retains delivery evidence. Both must be restored and reconciled together after data loss.

## Production boundaries

Set ORQESTRA_PROFILE=production, use a unique randomly generated JWT secret of at least 32 bytes, and authenticate the dedicated Redis instance. The default profile is development for existing loopback installations. Test runs set the test profile and provision isolated PostgreSQL and Redis. All application listeners bind to 127.0.0.1. Production defaults disable signup and cron. To enroll the first account in a new installation, start the API privately with API_SIGNUP_ENABLED=true and no external ingress, register the account, stop the API and unset the flag before opening authorized ingress.

Keep operator credentials out of web proxy environment settings and access logs. The operator token is a separate, optional capability. The application does not support per-operator identities, multi-factor login, SSO or self-service recovery. Shield the service using a private network, VPN or an authenticated access gateway. Rotate the JWT secret only through a controlled restart of all API instances because it invalidates active sessions and changes account limiter keys. Never forward raw workflow data to centralized log systems. Keep API and dependency secrets out of supervisor command lines.

Install PostgreSQL and Redis natively on the same trusted host when possible. Use persistent service-owned data directories on local durable storage. For another host, use a private authenticated network and verified TLS. Set REDIS_TLS=true and REDIS_HOST to the hostname in the Redis certificate. Use the system trust store or supply the approved CA to Node via NODE_EXTRA_CA_CERTS. For PostgreSQL, require verified TLS such as sslmode=verify-full with a trusted CA. Restrict host listeners and firewall rules. Consider PostgreSQL connection pressure across every replica and process before changing PG_POOL_MAX (10 per process). Use sane disk and memory alerts. PostgreSQL stays on its persistent volume and regular backups are stored separately. Use Redis AOF with a documented fsync policy, regular RDB backups, and maxmemory-policy noeviction. BullMQ evidence must survive restarts and Redis must not evict keys. [Redis persistence](https://redis.io/docs/latest/operate/oss_and_stack/management/persistence/)

## Least-privilege setup for a new database

As a PostgreSQL administrator in psql, create a database owner for migrations and a distinct non-superuser runtime role. Enter passwords with psql's protected prompt. Keep the runtime role out of the owner role.

~~~sql
CREATE ROLE orqestra_owner LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE;
CREATE ROLE orqestra_runtime LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE;
\password orqestra_owner
\password orqestra_runtime
CREATE DATABASE orqestra OWNER orqestra_owner;
REVOKE CONNECT ON DATABASE orqestra FROM PUBLIC;
GRANT CONNECT ON DATABASE orqestra TO orqestra_runtime;
~~~

Use SCRAM authentication and restrict pg_hba.conf to the required roles, database and listener. Run npm run migrate with MIGRATION_DATABASE_URL bound to the owner of that confirmed new database. Apply [DEPLOYMENT.sql](DEPLOYMENT.sql) as the database owner afterward. It grants only the current runtime tables, sequence access and read access to the migration ledger. Review grants again after schema changes. Runtime services receive DATABASE_URL and have no migration credentials. The deployment smoke tests this grant layout. Do not apply this setup to the recovered database as an upgrade step.

## Reverse proxy

Keep the API binding private. Terminate HTTPS at a reverse proxy with a valid certificate and modern TLS, using request size and timeout limits consistent with the API. Strip client-supplied forwarding headers and set trusted equivalents. Enable API_TRUST_LOOPBACK_PROXY=true only when a single authorized proxy on the same host overwrites X-Forwarded-For and direct API access from other local accounts is restricted. Otherwise forwarded client identity is ignored and IP budgets share the proxy socket address. Keep health and operator paths restricted to approved origins or networks. Never log Authorization, API responses, or capability values. Example NGINX location within an approved TLS virtual host:

~~~nginx
location / {
    client_max_body_size 1m;
    proxy_pass http://127.0.0.1:3001;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $remote_addr;
    proxy_set_header X-Forwarded-Proto https;
    proxy_set_header X-Forwarded-Host $host;
    proxy_set_header Forwarded "";
    proxy_read_timeout 30s;
}
~~~

Configure /ops/ explicitly for the approved operator network, or keep it available only through loopback. Use HSTS on an HTTPS-only deployment after verifying certificate renewal and redirects. [NGINX proxy directives](https://nginx.org/en/docs/http/ngx_http_proxy_module.html)

## Supervision, upgrades and recovery

On Linux, install [the systemd template](deploy/orqestra@.service) with a dedicated unprivileged user, immutable release directory, and /etc/orqestra/service.env readable only by the supervisor. Store runtime settings there and keep migration settings separate. Adjust paths to the actual Node LTS installation. On Windows, start the five documented roles in separate consoles or use a supervisor that delivers cooperative shutdown. Grant access only to the application service identity and use a restricted environment file or credential store. The scripts/service.js launcher forwards shutdown over IPC to the Node service. For native Linux service supervision send SIGTERM. For a foreground Windows deployment use Ctrl+C. Avoid a supervisor that stops Node directly with TerminateProcess. Use preflight to check dependencies and the ledger before opening intake.

For an upgrade, verify artifact checksums, extract beside the old release, install dependencies from the lock, review breaking changes and prepare a matched release for every process. Fix any configuration or dependency preflight issue. Pause intake and scheduler, drain pending jobs and inspect stalled or uncertain work before proceeding. Record SQL fingerprints and inventory retained Redis evidence. Take a PostgreSQL custom-format dump with the read-only backup tool and a Redis-native snapshot in protected storage. Verify digests and restore into separate disposable targets. Confirm every migration checksum from the backup, run read-only migration status, and apply only approved pending migrations. Start the matched release with cron disabled, run a log-only smoke, and verify the original rows, queue entries and accepted receipts before reopening intake. Keep the prior release and pre-cutover backups. Use the [project runbook](https://github.com/venkat-2006/Orqestra/blob/main/OPERATIONS.md) for the exact controlled cutover sequence.

If rollback is required, stop intake and compare queue evidence and database schema with the former code. A compatible binary rollback after a drained deployment may be safe. After new writes or external effects, preserve a fresh snapshot and prefer a forward fix or restore to a separate destination. Never restore a stale backup over the original. Operator reconciliation records eligible managed infrastructure outcomes and never replays a workflow. Review uncertain external actions manually.

Inventory storage growth for executions, checkpoints, durable DLQ, outbox, retained Redis jobs and idempotency receipts via protected status and database statistics. Retain accepted idempotency receipts indefinitely. Review any archival or deletion proposal with an audited inventory, backup and restore, and separate authorization. Keep ambiguous, unmanaged and externally uncertain execution records and associated evidence available for review. No destructive retention job is installed.
# Deployment and incident checklist

1. Follow INSTALL.md for native Windows, native Linux or Linux Compose. Use Node.js 22.13 or later on a supported LTS major, PostgreSQL 16, authenticated Redis 7 and durable storage. Measure representative workflows before committing to a host size. Keep the dependencies and operator routes private.
2. Install the verified archive and generate configuration in a protected directory. Keep the migration login separate. Confirm all five service roles, authenticated readiness and disabled signup, cron, webhooks, alerts and OAuth where they are outside your approved scope. Automatic startup is optional. Review the systemd or Windows supervisor settings before enabling it.
3. Take authenticated PostgreSQL and Redis backups on a schedule set by the acceptable loss interval and before upgrades. Store encrypted, access-controlled off-host copies, record checksums, and keep vault keys and configuration in a separate protected recovery record. Rehearse recovery regularly and after changes to credentials, storage or topology.
4. If the host is lost, isolate a fresh replacement, provision supported dependencies, verify the archive and restore each backup to a separate target. Check migration checksums and original data fingerprints. Restore protected configuration and keys. Start with public features off and verify idempotent replay and retained jobs before admitting traffic.
5. If evidence diverges, stop intake, preserve both stores and separate confirmed failure from an uncertain external effect. Review application heartbeats, outbox age, lease state, disk pressure and failed finalization. Do not replay or delete uncertain work. Prefer a forward fix once writes or external actions have occurred. Rehearse and authorize any binary rollback separately.

Orqestra defaults to 100 saved workflows and 25 unfinished managed executions per owner. Owners can read existing workflows and replay accepted keys when at capacity. Manual and webhook admission returns 429 for new executions over the active limit. Cron advances over a rejected occurrence, with the last successful admission unchanged. Keep a daily quota and rate limits for the intended load. PostgreSQL and Redis must have headroom for retained jobs, receipts, revisions and checkpoints. This release performs no automatic deletion of original execution evidence. [Operations](OPERATIONS.md) · [Resource and security boundaries](SECURITY.md)
