# Orqestra rc.13 qualification evidence

Use the verified package and exact CI for distribution verification. The self-hosted recommendation stays NO-GO for v1.0.0 promotion pending independent human onboarding and the owner's licensing, support and publication decisions.

## Method

- Run the load benchmark in dedicated isolated PostgreSQL and Redis. It records percentiles, admission throughput, queue depth and resource samples for a fixed synthetic history and DAG workloads. It never targets the recovered database.
- Run the host-loss rehearsal from the verified archive with synthetic credentials. Its timing begins after service loss and uses available dependency binaries and local fixture backups. The tested recovery point is quiesced. Writes between backups and ambiguous external action outcomes are outside that recovery point.
- Use exact candidate CI for Chromium, Firefox, Linux WebKit, clean package installation, Linux Compose, workflow validation, audits and repeatable packaging. Automated onboarding is a separate technical measurement.

See [stable scope and owner gates](STABLE_RELEASE.md), [production operations](PRODUCTION.md) and [security limits](SECURITY.md). The public Vercel deployment is a free static site with documentation, templates and a browser playground.
