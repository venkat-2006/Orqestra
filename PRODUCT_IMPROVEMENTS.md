# Orqestra product improvements

This backlog tracks versioned work after the completed roadmap. Each release remains independently deployable.

## Completed in rc.4

| Problem and impact | Improvement | Priority and complexity | Security and reliability | Verification |
| --- | --- | --- | --- | --- |
| The landing page waited for client rendering and loaded a large shared bundle. | Build the landing HTML with Vite and progressively enhance a labeled success/failure illustration. | High, medium | The landing page can render before JavaScript. Illustration controls make no API calls. | Three alternating Lighthouse runs per release, local network traces and Chromium tests for navigation and simulation. |
| Common workflow and diagnosis steps required switching tools or reading raw JSON. | Add validated JSON/YAML editing, editor focus and snapping, searchable output trees and a recorded timing waterfall. | High, medium | Definition changes still require authentication and explicit save. Canvas coordinates stay out of execution snapshots. | Drag, validate, save, execute and inspect in a disposable browser journey. |
| A first workflow needed a clearer starting point and a deterministic transformation. | Add guided onboarding, shareable simulations and the select-fields action and template. | Medium, low | Exact field names, one direct dependency and bounded JSON. Public simulations stay in the browser. | JSON/YAML round trips, own-property tests, and a real worker run in isolation. |

## Current release

rc.5 is verified locally. The release adds owner-scoped workflow change previews, stale-edit protection and typed manual inputs on immutable execution snapshots. The isolated browser journeys pass in Chromium, Firefox and WebKit. PostgreSQL and Redis require authentication on the recovered host. [Deployment and release artifact](OPERATIONS.md#verified-100-rc5-cutover) · [Visual and performance review](DESIGN_REVIEW.md#rc5-workflow-review)

## rc.6 candidate

The static project site and API documentation build independently from the runtime. The native product adds visual input authoring, direct dependency field suggestions, and a compact layout for small graphs and empty dashboards. Public runtime hosting still needs an authorized persistent environment. [Hosting decision](HOSTING.md) · [Layout review](DESIGN_REVIEW.md#rc6-layout-review)

## rc.7 priorities

1. Design the immutable revision ledger and restore-as-new flow, including baseline provenance, owner isolation and retry-safe concurrent updates. Verify a migration in a disposable copy before proposing local rollout.
2. Confirm a budget and account for a separate hosted runtime with five supervised roles, separate credentials, verified backups and private database networking.
3. Measure large-graph editing and stylesheet costs on slower devices. Investigate narrow Scalar layouts and use responsive screenshots alongside keyboard testing.

## Next-release candidates

| Problem and user impact | Proposed improvement | Priority and complexity | Security and reliability implications | Status and verification criteria |
| --- | --- | --- | --- | --- |
| Users can review pending edits but cannot inspect or restore past authored definitions. | Design an immutable revision ledger and restore-as-new workflow. Start with an additive schema and an explicit rollout decision. | 1, high | Scope history to the owner and preserve all execution snapshots. Define retention and permission semantics before storing revisions. | Open. Prove concurrent writes, immutable revisions and safe restores without fabricating history. |
| Input declarations require JSON or YAML editing, and large diffs are hard to scan. | Add a visual input inspector, graph highlights for changed nodes and clearer conflict resolution. | 2, medium | Reuse validation, keep prototype and input bounds, and render only safe comparison fields by default. | Open. Test keyboard navigation, redacted previews and stale saves in all three CI engines. |
| Main-thread blocking still varies under the same mobile profile. | Repeat matched traces on a dedicated host. Measure the authenticated overview and representative 40- and 100-step graphs separately. | 3, medium | Preserve the pre-rendered page and the accessible controls. | Open. Report medians and ranges. Investigate outliers above 200 ms rather than rely on the median alone. |
| Authorized operators share one capability. | Design individually scoped operator access with auditable revocation. | 4, high | Preserve the monitoring and recovery boundary and require separate approval for credential or schema changes. | Design only. Prove least privilege and scoped revocation before rollout. |

## Longer-term opportunities

### rc.5 delivery decisions

- The draft preview and conditional updates address everyday edit conflicts. A future revision ledger needs a separately approved additive migration, owner-scoped retention rules and restore-as-new semantics. Do not infer authored revisions from prior execution snapshots.
- Typed manual inputs and a deterministic reader support direct data transformation. Higher-priority follow-ups include previewing field declarations in the visual editor and improving comparison for larger graphs.
- Branching remains a design item. A safe design needs a durable decision for each branch, explicit skipped-edge and join semantics, and compatibility tests across retries and snapshot versions. Generated clients remain deferred pending stabilization of the API contracts.

| Problem and user impact | Proposed improvement | Priority and complexity | Security and reliability implications | Status and verification criteria |
| --- | --- | --- | --- | --- |
| Long waits can require an operator decision. | Specify cancellation semantics for queued work and uncertain external effects. | Medium, high | No automatic retry or replay of uncertain effects and no deletion of evidence. | Design only. Verify lease fencing, external-effect evidence and race conditions before enabling a cancellation action. |

## Decisions awaiting approval

| Problem and user impact | Proposed decision | Priority and complexity | Security and reliability implications | Status and verification criteria |
| --- | --- | --- | --- | --- |
| Public distribution has licensing and deployment prerequisites. | Confirm license and attribution, publication channel and any public ingress policy. | Owner decision, medium | Requires explicit approval for exposure, external publication, or licensing changes. | Blocked. Confirm all three decisions and verify the approved distribution settings. |
