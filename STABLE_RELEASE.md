# Self-hosted v1.0.0 release gates

Orqestra Self-hosted ships the runtime, dashboard, CLI and SDK for developer-managed infrastructure. Orqestra Cloud is a future managed edition. The public site and playground remain available independently.

## Frozen scope

- **Supported.** Private self-hosted orchestration on Windows and Linux, the native and Compose deployment paths, password authentication, owner isolation, workflow import and revision-aware sync, durable DAG execution, CLI, SDK, scoped API keys, operator evidence and data recovery procedures.
- **Optional.** Privately enabled cron, signed webhooks, origin-bound HTTP actions, execution alerts and automated service startup after an operator review.
- **Experimental.** Trusted custom action extensions and closed staging profiles. Use these with reviewed configuration and controlled tenants.
- **Fixture-verified.** GitHub and Google OAuth flows, GitHub events, Slack and Discord delivery, and authenticated upstream REST. Real provider operation requires a separately authorized test.
- **Deferred.** Managed cloud execution, unrestricted signup, public webhook ingress and public tenant commitments.

## Qualification matrix

Current recommendation is **NO-GO for v1.0.0 promotion** while the mandatory owner and independent onboarding gates remain open. See [qualification evidence](QUALIFICATION.md) for measured results and current technical status.

| Gate | Evidence to require | Residual risk and owner action |
| --- | --- | --- |
| Install and upgrade | Verified tarball, clean native and Compose installs, least-privilege grants, migration checksum and cutover evidence | Select the intended supported platform and verify prerequisites on a representative installation. |
| Disaster recovery | Fresh restore of the package, PostgreSQL backup, Redis RDB and protected vault configuration, plus worker crash and uncertain side-effect tests | Select recovery objectives and off-host backup cadence. Measured fixture times do not cover procurement or uncheckpointed writes. |
| Load and resource limits | Synthetic load profile and measured latencies, queue depth, memory and recovery time, concurrent resource bounds | Establish capacity with representative tenant data, storage retention and outbound call patterns before adding load. |
| Security | Dependency and secret scans, owner isolation, webhook and SSRF tests, protected runtime role and vault recovery | Define incident ownership, external review requirements and a security disclosure contact before distribution. |
| Independent human onboarding | **Pending.** An independent developer installs, signs in, imports a starter, configures a scoped key, replays an event, inspects a checkpoint, diagnoses a failure and restarts | Record the time and any undocumented steps. An automated clean-room test does not replace this gate. |
| Licensing, distribution and support | **Pending.** Package metadata declares ISC and repository license text is absent | Confirm the license text, release channels, dependency notices, support commitments and permission to publish. |
| Managed cloud readiness | **Not applicable to self-hosted promotion.** Persistent HTTPS staging and real providers remain deferred | Approve segregated infrastructure, provider testing, tenant and recovery gates and a sustainable operating budget separately. |

The package metadata declares ISC. The repository has no project license text, and the release archive remains private. Confirm applicable licensing and third-party notices before public distribution. There is no approved service or security-response commitment.

## Controlled promotion after approval

Confirm the signed-off evidence matrix and exact source commit. Prepare stable version metadata and release notes, rebuild and compare tarball hashes, verify clean installation and exact CI, then obtain publication and tag approval for the approved channels. Preserve the guarded deployment and rollback artifacts. Keep managed Cloud unavailable until its own gates pass.

Draft stable notes cover durable workflow orchestration, Windows and Linux installation, the private workspace, CLI and SDK, deterministic workflow-as-code, scoped delivery and operator recovery. Release notes must retain the external provider verification and storage-retention limitations.
