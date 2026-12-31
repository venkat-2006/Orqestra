# Self-hosted v1.0.0 release gates

Orqestra Self-hosted ships the runtime, dashboard, CLI and SDK for developer-managed infrastructure. Orqestra Cloud is a future managed edition. The public site and playground remain available independently.

1. Verify clean native Windows, native Linux and Linux Compose installs with least-privilege credentials. Time installation separately from onboarding.
2. Rehearse upgrade and isolated PostgreSQL and Redis recovery. Compare original rows, checkpoints, receipts and retained jobs. Simulate a worker crash during a run without repeating uncertain external actions.
3. Run representative load and abusive request scenarios with quotas, protected operator routes and resource limits. Record concurrency, queue lag, resource usage and error rates.
4. Ask an independent developer to install the archive, sign in, import and run a starter, issue a key, replay an event, inspect a checkpoint and resolve a stale revision. Record where they needed help.
5. Publish complete operations and support documentation, known limitations and a security contact. Confirm the license, redistribution channel and support commitments with the owner before external distribution.

The package metadata declares ISC. The repository has no project license text, and the release archive remains private. Confirm applicable licensing and third-party notices before public distribution. There is no approved service or security-response commitment.

Cloud launch additionally requires an authorized persistent staging host, HTTPS and private dependencies, real provider verification, tested tenant resource limits, recoverable backups and a sustainable operating budget. Self-hosted launch can proceed independently once its required gates are met.
