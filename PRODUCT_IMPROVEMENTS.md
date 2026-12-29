# Orqestra product improvements

This backlog tracks versioned work after the completed roadmap. Each release remains independently deployable.

## Completed in rc.4

| Problem and impact | Improvement | Priority and complexity | Security and reliability | Verification |
| --- | --- | --- | --- | --- |
| The landing page waited for client rendering and loaded a large shared bundle. | Build the landing HTML with Vite and progressively enhance a labeled success/failure illustration. | High, medium | The landing page can render before JavaScript. Illustration controls make no API calls. | Three alternating Lighthouse runs per release, local network traces and Chromium tests for navigation and simulation. |
| Common workflow and diagnosis steps required switching tools or reading raw JSON. | Add validated JSON/YAML editing, editor focus and snapping, searchable output trees and a recorded timing waterfall. | High, medium | Definition changes still require authentication and explicit save. Canvas coordinates stay out of execution snapshots. | Drag, validate, save, execute and inspect in a disposable browser journey. |
| A first workflow needed a clearer starting point and a deterministic transformation. | Add guided onboarding, shareable simulations and the select-fields action and template. | Medium, low | Exact field names, one direct dependency and bounded JSON. Public simulations stay in the browser. | JSON/YAML round trips, own-property tests, and a real worker run in isolation. |

## Current release

rc.4 is verified locally. [Deployment, evidence and release artifact](OPERATIONS.md#verified-100-rc4-cutover) · [Visual and performance review](DESIGN_REVIEW.md#rc4-review)

## Next-release candidates

| Problem and user impact | Proposed improvement | Priority and complexity | Security and reliability implications | Status and verification criteria |
| --- | --- | --- | --- | --- |
| Remaining main-thread blocking makes first interaction slower on constrained systems. | Repeat trace comparisons on a dedicated host. Attribute style/layout and browser overhead before changing rendering or assets. | High, medium | Keep the page usable with JavaScript off and retain its accessible controls. | Open. Compare medians and variability for three or more runs per build, aiming for TBT below 200 ms under the agreed profile. |
| Browser compatibility evidence currently covers Chromium. | Add bounded Firefox and WebKit smoke tests for docs, editor keyboard actions, and request confirmations when official binaries are available. | High, medium | Test without touching the recovered services. Keep the isolated auth boundaries and avoid weakening Chromium assertions. | Open. Pass both browser engines on the same candidate and record platform exclusions. |
| Whole-workflow edits give little visibility into what changed. | Add an owner-scoped review of the pending definition and dependency changes before save. | Medium, medium | Render untrusted values as text, avoid displaying sensitive action values by default, and preserve immutable execution snapshots. | Open. Verify existing definitions, redacted diffs, owner isolation and safe handling of invalid imports. |

## Longer-term opportunities

### rc.5 delivery decisions

- The draft preview and conditional updates address everyday edit conflicts. A future revision ledger needs a separately approved additive migration, owner-scoped retention rules and restore-as-new semantics. Do not infer authored revisions from prior execution snapshots.
- Typed manual inputs and a deterministic reader support direct data transformation. Higher-priority follow-ups include previewing field declarations in the visual editor and improving comparison for larger graphs.
- Branching remains a design item. A safe design needs a durable decision for each branch, explicit skipped-edge and join semantics, and compatibility tests across retries and snapshot versions. Generated clients remain deferred pending stabilization of the API contracts.

| Problem and user impact | Proposed improvement | Priority and complexity | Security and reliability implications | Status and verification criteria |
| --- | --- | --- | --- | --- |
| A shared operator capability limits attribution and revocation. | Evaluate individual scoped operator identities and auditable grants. | Medium, high | Preserve the separate operator boundary and default deny. Establish secure rotation and migration procedures before rollout. | Design only. Prove scoped authorization, revocation, redacted audits and backward-compatible recovery before implementation. |
| Long waits can require an operator decision. | Specify cancellation semantics for queued work and uncertain external effects. | Medium, high | No automatic retry or replay of uncertain effects and no deletion of evidence. | Design only. Verify lease fencing, external-effect evidence and race conditions before enabling a cancellation action. |

## Decisions awaiting approval

| Problem and user impact | Proposed decision | Priority and complexity | Security and reliability implications | Status and verification criteria |
| --- | --- | --- | --- | --- |
| The recovered PostgreSQL service binds to wildcard interfaces on this host. | Review other database clients and firewall rules before changing the database listener. | High, medium | Changing the database listener could interrupt other clients and requires a separate maintenance window. | Approval required. Verify the expected bind addresses and all authorized clients after any approved change. |
| Public distribution has licensing and deployment prerequisites. | Confirm license and attribution, publication channel and any public ingress policy. | Owner decision, medium | Requires explicit approval for exposure, external publication, or licensing changes. | Blocked. Confirm all three decisions and verify the approved distribution settings. |
