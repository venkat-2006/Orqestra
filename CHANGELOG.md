# Changelog

## 1.0.0-rc.13

- Bound workflows and unfinished executions per owner across concurrent admission paths.
- Bounded workflow definition sizes and serialized step output while preserving existing checkpoints and receipts.
- Removed the fixed three-second delay from log actions and retained their existing checkpoint output.
- Added an isolated host-loss rehearsal and extended the synthetic load benchmark with parallel graphs, webhook replays and worker recovery.
- Clarified the supported self-hosted scope, recovery procedures, public playground and stable promotion gates.

## 1.0.0-rc.12

- Added revision-aware workflow sync previews and explicit non-destructive apply.
- Added bounded SDK polling and starter projects for event intake, health checks, reporting and background runs.
- Added private runtime configuration generation, a Compose installation path and stable release gates.
- Surfaced failed runs and quota usage and bounded execution history and overview query times.

## 1.0.0-rc.11

- Added protected local service management for the five Windows application roles, including authenticated dependency checks and graceful restart.
- Added owner-scoped browser session inventory, individual and bulk revocation, and provider unlinking with a last-method safeguard.
- Added opt-in Slack and Discord execution alerts with durable deduplication, bounded delivery and uncertain-outcome diagnostics.
- Expanded the hosted staging runbook with persistent infrastructure options and explicit release gates.

## 1.0.0-rc.10

- Added opt-in GitHub and Google sign-in with explicit linking, revocable browser sessions and personal workspace usage.
- Added a master-key ring, resumable credential re-encryption and a retirement verification command.
- Added owner-scoped webhook delivery diagnostics and an execution summary export that omits raw output.
- Added GitHub issue intake, Slack and Discord notifications verified with fixtures, and offline workflow validation and comparison.
- Added a portable single-host deployment layout with separately supervised application roles.

## 1.0.0-rc.9

- Added workflow-scoped developer API keys with one-time issuance, expiration, revocation and SDK support.
- Added private signed webhooks with rotation, timestamp validation and durable delivery receipts.
- Added checkpointed branching and joins, plus an order-routing example that works without external services.
- Added an optional encrypted, origin-bound HTTP credential vault with masked dashboard and CLI management.
- Added a lightweight public API endpoint index with the full Scalar reference available on demand.

## 1.0.0-rc.8

- Ship a server-side JavaScript and TypeScript SDK for saved definitions, manual execution receipts and checkpoint inspection.
- Add opt-in daily execution admission quotas shared by manual and scheduled intake.
- Provide a private hosted-staging profile and a workflow-as-code example for processing a paid-order event.

## 1.0.0-rc.7

- Record immutable workflow definitions, compare revisions in the editor, and restore a definition as a new revision with any cron schedule paused.
- Show the accepted revision on new executions and add CLI list, detail, compare and restore commands.
- Add the deterministic `rename-fields` action and a browser-only mapping example.
- Verify the static site both at the domain root and under a project path. Skip duplicate or superseded public releases after verification.

## 1.0.0-rc.6

- Added a separate static project site with prefix-aware routes, documentation, browser simulations and a read-only API reference.
- Added visual editing for manual input names, descriptions, types, required flags and defaults. The field-selection action can pick declared input names from a direct dependency.
- Tightened mobile and workspace spacing, made the canvas fit short workflows more naturally, and stopped the dashboard trend panel from stretching to fill its neighbor's height.

## 1.0.0-rc.5

- Review proposed workflow changes before saving. Dashboard edits reject stale definitions, and API and CLI callers can opt into the same check.
- Define typed manual inputs and use the `workflow-inputs` action to deliver accepted values to the graph. Retries and idempotent requests retain the original snapshot and defaults.
- Try the report-request template and its isolated sample input simulation. The dashboard, CLI and Scalar reference support the production input contract.

## 1.0.0-rc.4

- The landing page ships as pre-rendered HTML with small, progressively enhanced controls and an interactive checkpoint illustration.
- The workflow editor adds validated JSON/YAML editing, focus mode and grid snapping. First-run guidance connects the dashboard, templates and playground.
- Select fields projects exact keys from one dependency without network access. The gallery includes a matching workflow and simulation.
- The execution explorer adds searchable output trees and step timing. The overview reports failed and retried runs, and operators can opt into bounded live polling.
- CLI execution history supports status, search and date filters.

## 1.0.0-rc.3

- Convergence brand, editorial landing page, and refined light and dark workspace.
- Self-hosted Scalar reference, documented REST operation IDs, and a searchable developer guide.
- Owner-scoped editor layout in workflow definitions and portable exports. New execution snapshots exclude layout coordinates.
- Step-by-step simulation controls and dependency previews in the template gallery.

## 1.0.0-rc.2

- Introduces an Orqestra product website, browser-only workflow playground, portable template gallery and searchable documentation.
- Redesigns the authenticated workspace with shared themes, navigation, visual DAG controls, execution history and authorized operational evidence.
- Adds owner-scoped history filters, seven-day execution counts, redacted execution graph topology and cron expression previews. The existing schema and orchestration engine are unchanged.

## 1.0.0-rc.1

- Production configuration profiles, loopback listeners, optional trust for a single loopback proxy, separate signup control, Redis TLS settings, readiness and bounded worker concurrency.
- Reproducible application, dashboard and CLI distribution with checksums, locked runtime dependencies and dependency notices.
- GitHub Actions verification and artifact preparation. No package registry or automatic GitHub Release publication.
- Windows and Linux installation and operations guidance, restore and upgrade gates, and a disposable benchmark.
- Preserved owner-scoped workflows, parallel DAG checkpoints, retries, durable outbox and DLQ, replay protection, API idempotency, distributed limits, operator diagnostics, and the developer CLI and dashboard.

The rc.1 release required Node.js 22.13 or newer and was tested with PostgreSQL 16 and Redis 7. Its migration ledger was at 0006, and cron remained paused in the recovered local deployment at that cutover.
