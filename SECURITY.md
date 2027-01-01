# Security policy

## Reporting a vulnerability

Send suspected security issues privately to Venkat through the repository's [private vulnerability reporting form](https://github.com/venkat-2006/Orqestra/security/advisories/new). Public GitHub Issues are for ordinary bugs and feature requests.

Include the affected version or commit, impact, affected component and a minimal description using synthetic data. Remove credentials, private URLs, customer data and raw logs. Venkat reviews reports on a best-effort basis and coordinates disclosure privately. [Community support](SUPPORT.md)

## Maintainer checklist

- Review dependency alerts and pinned build inputs. Audit both runtime and build packages, rebuild with the lockfile, and check licenses, notices and SBOMs after updates.
- Triage private reports with redacted evidence. If a real credential is exposed, hold affected publication and coordinate revocation or rotation before resuming. Preserve the incident record privately.
- Verify authenticated backups, protected key escrow and isolated restores. Review disk growth, retained queue evidence and recovery objectives separately from deployment.
- Verify package SHA-256, provenance, exact CI, archive inventory and public endpoints before promoting a release. Check the fallback after public site changes. [Data handling](PRIVACY.md) · [Release gates](STABLE_RELEASE.md)

## Secret scanning

## Master-key rotation in rc.10

Configure `CREDENTIAL_KEYRING` as comma-separated `id:64-lowercase-hex` entries and choose `CREDENTIAL_ACTIVE_KEY_ID`. Keep the existing `CREDENTIAL_ENCRYPTION_KEY` available while format-1 records exist. The rc.10 envelope authenticates its key identifier and owner/resource context. Deploy code that understands all key formats to every API and worker before choosing a new active writer key. Keep the keyring outside the database and Git.

Use a temporary, non-owning maintenance role via `CREDENTIAL_ROTATION_DATABASE_URL`. Grant only schema usage, SELECT on the required row and context columns, and UPDATE on `workflow_credentials.ciphertext` and `workflow_webhooks.secret_ciphertext`. Run `node scripts/rotate-credentials.js status`, bounded `apply` calls until zero remain, then `verify`. Run the final verification after all writers use the active key. The command authenticates every envelope using that key alone. It reports counts, skips rows locked by another transaction and resumes by selecting remaining old-format rows. Credential and webhook references and versions remain stable. Keep retired keys in protected backup escrow while backups containing their ciphertext remain restorable.

Webhook diagnostics hold up to 128 entries per hook and the API exposes only the configured recent window. Overwrites bound storage, and unverified signatures get at most one diagnostic write per hook per minute. Authentication and acceptance still use signed requests, transaction receipts and existing limits. A diagnostic write can fail independently of an accepted execution. [OAuth security configuration](OAUTH.md)

Keep actual environment files, credentials, private keys, logs, database dumps, and recovery transcripts outside Git. Only the blank or nonfunctional values in the example environment file are intended to be shared. Test credentials must be disposable and generated at runtime.

From the repository root, use these commands:

```text
node Orqestra/scripts/scan-secrets.js working
node Orqestra/scripts/scan-secrets.js staged
node Orqestra/scripts/scan-secrets.js history
git config --local core.hooksPath .githooks
```

The hook runs the staged scan and fails closed. Findings show the path, line, and detector, with commit IDs for history. Review findings locally. Share only redacted metadata. The working scan excludes ignored files, and the history scan covers commits reachable from local refs. These lightweight rules supplement GitGuardian and cannot establish that a repository is free of secrets.

On a POSIX or WSL checkout, run `chmod +x .githooks/pre-commit` if Git reports that the hook is not executable. Verify installation with `git hook run pre-commit`.

[Gitleaks](https://github.com/gitleaks/gitleaks) is an optional additional detector with a wider rule set. With a user-approved current Gitleaks installation on PATH, run `node Orqestra/scripts/scan-secrets.js gitleaks` from the root to scan the staged diff. That wrapper suppresses raw output and returns only status. Gitleaks can run natively on Windows or in WSL with access to the repository. GitGuardian remains enabled.

If a check reports a potential leak, record the detector, affected path, commit, and line. Confirm the exact occurrence before changing credentials or history. Treat a real credential as compromised and rotate or revoke it with the owner's approval. A subsequent commit does not erase a prior occurrence. A suspected fixture or false positive still needs confirmation against the originating finding.

Integration PostgreSQL roles and passwords are generated per test run and passed to the disposable cluster at runtime. The local scanner distinguishes literal URL passwords and embedded connection-string passwords from comparisons against a username or checks that a supplied password is present.

## Confirmed GitGuardian false positive

Incident #44419974 flagged the JavaScript boolean expression `!url.port` in `Orqestra/integration/environment.js:8` at commit `43a6e36` as a Generic Password. The dashboard confirmed that the match was the port-presence check. The earlier hypothesis about the neighboring PostgreSQL role name was incorrect. The expression disclosed no credential, and no rotation or history rewrite was required. The repository owner addressed the incident in GitGuardian. GitGuardian remains enabled.

The isolated test runner still generates a fresh PostgreSQL role and password for each run. The scanner regression test covers the original boolean condition as well as real credential-shaped URL literals.

## Operator diagnostics

Keep `OPS_TOKEN` separate from the JWT secret and store it only in protected local configuration. Operator routes are disabled with a blank token. Keep the API on loopback or behind an explicitly configured trusted HTTPS boundary. Operator authentication does not accept user JWTs. Requests and logs omit authorization values, workflow snapshots, step outputs, raw failed reasons, and Redis payloads. Use the response request ID to correlate incidents. Rotate the operator token by replacing the protected value and restarting the API through the runbook. A shared token represents one operator identity, so use appropriately restricted access to that credential and to the structured audit logs.
# Phase 8 developer interfaces

The production dashboard runs on the API origin with a restrictive Content Security Policy. It stores the user JWT and separate operator capability in memory. Protected API calls still use the original authentication and distributed limits. The Operations page requires the same separate bearer capability as the direct API. The asset directory holds only built public files. Keep workflow exports private because step configuration can contain application data.

The CLI uses Windows DPAPI for saved credentials, scoped by API origin and the current Windows account. It accepts an environment-supplied JWT for automation and refuses HTTP origins except loopback. Credentialed requests refuse redirects. Supply operator credentials through protected configuration. Preserve browser sessions and Windows credential files as private local state.

New trusted local actions are reviewed code and must be side-effect-free, with cooperative cancellation and bounded JSON output. Keep arbitrary user scripts and executable plugin loading outside the registry. The built-in HTTP action retains the Phase 7 destination and replay restrictions.

## Production audit

The review covered HTTP input limits and validation, owner scoping, separate operator authentication, JWT algorithm selection, distributed limits and idempotency, DAG and action validation, HTTP destination and replay policies, dashboard rendering and headers, and CLI storage and redirect handling. Phase 9 explicitly binds listeners to loopback, defaults production signup and cron to disabled, requires an authenticated production Redis connection and a strong JWT secret, and disables HTTP response caching for API data. Proxy trust is off unless enabled for a single authorized loopback proxy. Deploying the least-privilege grant template uses a separate runtime account.

Keep the release internal until the owner confirms licensing and approves publication. The build includes runtime dependency notices and tests the package inventory. CI uses read-only repository permissions and immutable actions. The existing shared operator capability, local audit log retention and browser memory-only credentials remain deployment considerations. [Production controls](PRODUCTION.md)

The final candidate passed the registry audit and working-tree and staged secret scans. The history scan reported the same three previously reviewed synthetic fixture matches. The local cutover confirmed loopback-only application listeners and verified backups, original rows and retained queue evidence. [Release verification](OPERATIONS.md#verified-100-rc1-cutover)

## Interactive API reference

The bundled API reference sends test requests only to the current origin under the normal authorization and rate limits. It keeps authentication values in memory, disables Scalar authentication persistence and external proxying, and asks for confirmation before mutating requests. Ordinary and operator bearer tokens remain separate. Use an isolated account for examples and download the OpenAPI JSON directly when generating clients.

The rc.4 field-selection action accepts exact bounded names and reads own properties of a single direct dependency. It rejects prototype keys, does not evaluate expressions and uses the existing output size limit for trusted local actions. Workflow definition edits use the same authenticated validation route as imports. The output inspector renders stored content as text.

## rc.5 workflow security

Workflow updates check the owner and optional definition token under the same PostgreSQL row lock. A stale token returns `412`. The editor displays the configuration change category without rendering raw changed values in its review. The token is scoped to the definition and workflow ID. It grants no access and supplies no version history.

Manual input declarations and submitted values are bounded. Non-secret accepted values and resolved defaults are persisted with the execution. The input-reader action performs no I/O or arbitrary evaluation. It makes its result available to declared dependent steps and to the owner through normal checkpoint inspection. The API's projected workflow snapshot and operations evidence omit the accepted values. Send the original explicit input values with an API idempotency key after a lost response. Successful replays use the original receipt even if defaults or declarations have since changed.

### Recovered host network findings

- The pre-cutover PostgreSQL service listened on wildcard IPv4 and IPv6 addresses and trusted loopback logins. Unauthenticated Redis commands also succeeded on loopback. The maintenance inventory found four PostgreSQL databases. The owner approved retiring the abandoned Hospital Management System's trust-based login. Its configuration and databases were preserved.
- PostgreSQL 16 now listens only on IPv4 and IPv6 loopback. The parsed HBA contains no `trust` rules. Valid SCRAM logins for the dedicated Orqestra runtime and existing administrative role succeeded after restart. Invalid credentials were rejected. Migration credentials are stored separately from the application process environment. [PostgreSQL HBA rule ordering](https://www.postgresql.org/docs/16/auth-pg-hba-conf.html)
- Redis on port 6380 remains on loopback. Its persistent ACL requires authentication after restart. Unauthenticated `PING` returned `NOAUTH` and the Windows application connection authenticated successfully. [Redis security](https://redis.io/docs/latest/operate/oss_and_stack/management/security/)
- Credential files and original configuration backups are ACL-restricted outside Git. The production profile required a new JWT signing key, so older browser and CLI sessions must sign in again. The API and health listeners remain on IPv4 loopback. Keep protected configuration copies available for an approved rollback, and compare restored data and replay evidence in isolation before considering any live restoration. [Verified cutover](OPERATIONS.md#verified-100-rc5-cutover)

## Public site exposure

Workflow revision routes reuse authenticated owner scoping and workflow rate limits. The runtime receives read and append privileges on revision rows. Restore requires the current opaque token, revalidates the recorded definition and pauses restored cron schedules. JSON and YAML comparisons render definition content as text. Use non-secret definition values because versions retain old values until workflow deletion. The public site has no user workflow revision data.

The public artifact includes browser-only examples and the API contract. It excludes the dashboard and service routes. Scalar runs in documentation mode and its fetch adapter allows only the same-origin OpenAPI file. The static HTML applies a Content Security Policy via a meta tag. It accepts no account credentials and connects to no orchestration instance. The GitHub Pages server does not offer application response-header configuration. [Hosting boundaries](HOSTING.md)

A future hosted runtime needs its own private PostgreSQL and Redis, operational credentials and owner account. Enforce HTTPS and keep the HTTP action allowlist empty until each destination is reviewed. Preserve the current last-mile DNS filtering, rejection of non-public addresses, and disabled redirects and ambient proxies. Deny access to cloud metadata services at the infrastructure layer as well. Never publish the recovered database, Redis archive or application configuration with the site.
# Developer credential boundaries

Developer API keys use 32 random bytes. The database keeps a SHA-256 digest and a public key selector, with owner, workflow, scope and expiration metadata. Issuance returns the value exactly once. Audit messages include internal identifiers and omit key material and user-supplied labels. The latest-use timestamp can lag successful authentication by up to one minute.

Webhook secrets and HTTP bearer credentials use version-1 AES-256-GCM envelopes with a fresh 96-bit nonce and authenticated owner and resource context. The master key belongs in the protected service environment and a separately secured recovery copy. Never include it with a database export. Restore it through the secret store. Before rc.10, master-key rotation required freezing intake, draining old work, retaining a protected backup, selecting a new key and reissuing credentials and webhook secrets. rc.10 introduced a key ring and resumable re-encryption utility; follow [the current rotation procedure](#master-key-rotation-in-rc10) rather than the earlier reissuance approach.

Credentialed HTTP responses persist only the upstream status. Credentialed actions have no automatic external replay contract. Private webhook delivery is off by default and stays off on hosted staging and the public product site. Signers should retain event identity and avoid embedding secret material in workflow inputs, output or definitions. [Integration guide](INTEGRATIONS.md)
# rc.11 security controls

Session-management IDs are opaque UUIDs scoped to the authenticated owner. Revocation uses the stored cookie digest and checks the application origin for changes. Unlinking requires recent authentication or the current password, prevents loss of the last usable sign-in method and invalidates existing provider browser sessions. Keep recovered OAuth settings off.

Execution alerts are disabled by default. A destination must pass the existing provider, destination allowlist, TLS, DNS and versioned owner-credential checks. Diagnostic responses and notifications omit workflow input, output, names, raw provider errors and decrypted credentials. A lost response is terminal and uncertain. Only an explicit provider rate-limit rejection permits a bounded retry.

The optional local supervisor runs as the existing service account. Protect its state directory and log files with filesystem permissions. The recovery command wakes an existing WSL distribution, and authenticated preflight runs before consumers can start.

The lockfile pins the Fastify static server's transitive `glob` dependency to a patched release while Fastify's declared range catches up. Keep the full dependency audit enabled. [First advisory](https://github.com/advisories/GHSA-ph72-6qx5-m2gq) · [Second advisory](https://github.com/advisories/GHSA-w4g8-mp59-hhc3)
# rc.12 resource and isolation review

Workflow sync uses the owner-scoped workflow endpoint and passes the reviewed revision as a write precondition. Preview reports the settings comparison and step IDs. Apply refuses step removal and trigger or schedule changes.

History uses keyset pagination with at most 50 results. Owner history and overview queries have a server-side statement timeout. Keep API and execution quotas configured alongside existing body, credential, diagnostic and alert limits. Measure owner-history access and queue growth under sustained tenant load before lifting hosted gates. Provider verification for this release uses isolated fixtures.
# rc.13 production security qualification

Creation and active admission take separate per-owner transaction locks. Workflow limits cover creation and import. The unfinished execution cap covers manual and webhook intake, and scheduled occurrences. Replay of an accepted receipt occurs before new-execution admission. Historical unmanaged executions are excluded from the new active cap. Submitted definitions are capped at 256 KiB, and new recorded outputs at 1 MiB per step. Existing definitions and checkpoints are retained.

The release checks owner-scoped parameterized SQL, password and login bounds, revocable browser sessions, scoped API keys, timestamped webhook signatures, private origins, DNS and redirect controls, output handling, and protected operator routes. Run with same-origin browser access behind the documented private proxy setup. Treat remote integrations as unverified until tested against authorized accounts. Inspect suspicious origins and forwarded headers at the gateway.

Residual risks include shared Redis and database capacity, indefinite durable receipt and job history, and amplification across larger graphs within the existing per-step bound. Restrict access to trusted operators, monitor resource usage and drain or close admission under storage pressure. The included checks are a source and fixture assessment. Independent external security review remains a separate decision.
