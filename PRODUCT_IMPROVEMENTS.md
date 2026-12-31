# Orqestra product improvements

This backlog tracks versioned work after the completed roadmap. Each release remains independently deployable.

## rc.12 priorities

1. Authorize a persistent synthetic staging host and verify HTTPS, private dependencies, unattended recovery, off-host backup restoration and cross-tenant isolation.
2. Verify real GitHub and Google callbacks, connecting and unlinking identities, operator-provisioned accounts and the first real hosted workflow.
3. Verify signed provider webhook intake and real Slack and Discord delivery with authorized disposable destinations. Keep fixtures as the repeatable CI baseline.

## rc.13 launch gates

1. Measure per-tenant admission, storage, memory and outbound budgets with representative and abusive traffic. Keep self-service registration closed until those limits and operator response procedures hold.
2. Rehearse vault retirement and host-loss recovery in staging. Validate service recovery targets and incident ownership.
3. Observe new developers importing, invoking and debugging workflows. Improve first-run friction and keyboard/accessibility issues based on those sessions.

## rc.10 priorities

1. Verify hosted recovery with a separate synthetic workspace and persistent workers. Add real GitHub and Google sign-in only after owner isolation, admission and abuse controls pass hosted tests.
2. Add a versioned master-key ring and a verified re-encryption command. Exercise interruption, retirement and rollback with disposable encrypted credentials.
3. Verify GitHub event ingestion and a notification integration against authorized accounts. Document redaction and stable event identity for provider retries.
4. Build richer delivery diagnostics and credential-operation audit history while keeping signed request bodies, headers and secrets out of diagnostics.
5. Reduce the optional full Scalar bundle's cold transfer time. Keep the endpoint index and the raw OpenAPI document available independently.

## Completed in rc.4

| Problem and impact | Improvement | Priority and complexity | Security and reliability | Verification |
| --- | --- | --- | --- | --- |
| The landing page waited for client rendering and loaded a large shared bundle. | Build the landing HTML with Vite and progressively enhance a labeled success/failure illustration. | High, medium | The landing page can render before JavaScript. Illustration controls make no API calls. | Three alternating Lighthouse runs per release, local network traces and Chromium tests for navigation and simulation. |
| Common workflow and diagnosis steps required switching tools or reading raw JSON. | Add validated JSON/YAML editing, editor focus and snapping, searchable output trees and a recorded timing waterfall. | High, medium | Definition changes still require authentication and explicit save. Canvas coordinates stay out of execution snapshots. | Drag, validate, save, execute and inspect in a disposable browser journey. |
| A first workflow needed a clearer starting point and a deterministic transformation. | Add guided onboarding, shareable simulations and the select-fields action and template. | Medium, low | Exact field names, one direct dependency and bounded JSON. Public simulations stay in the browser. | JSON/YAML round trips, own-property tests, and a real worker run in isolation. |

## Current release

rc.11 runs locally with supervised recovery, browser session controls and opt-in execution alerts, alongside the existing workspace and integration tooling. OAuth and provider delivery passed fixture checks. Real provider verification and public runtime hosting require an authorized persistent staging environment. [Verified deployment](OPERATIONS.md#verified-100-rc11-cutover) · [Application integration guide](INTEGRATIONS.md) · [Hosting requirements](HOSTED_STAGING.md)

## rc.7 release changes

Revision history records creation, edits and safe restores in the workflow transaction. The workspace compares graphs and source documents and labels existing-definition baselines. The CLI can list, compare and restore. The mapping template demonstrates `rename-fields` without making network requests.

## rc.8 priorities

1. Establish a private hosted staging workspace with synthetic fixtures, verified recovery and separate credentials.
2. Deliver application-to-workflow integration with the JavaScript and TypeScript SDK, workflow-as-code examples and an owner quota.
3. Add OAuth, scoped service keys, verified webhooks and encrypted action credentials before opening signup or execution to the public.
4. Add durable conditional branching after specifying skip, join and recovery semantics. Continue dense-graph interaction profiling after these adoption gates.

## Next-release candidates

| Problem and user impact | Proposed improvement | Priority and complexity | Security and reliability implications | Status and verification criteria |
| --- | --- | --- | --- | --- |
| Comparing large text definitions still takes time. | Add changed-line highlights and allow comparisons between any two saved revisions in the workspace. | 1, medium | Keep values confined to owner-only comparisons. | Graph comparisons and restore shipped in rc.7. |
| Large diffs remain hard to scan in the editor. | Highlight changed graph nodes and clarify conflict resolution. | 2, medium | Reuse validation, keep prototype and input bounds, and render only safe comparison fields by default. | Visual input editing shipped in rc.6. Verify the remaining comparison changes with keyboard navigation, redacted previews and stale saves in all three CI engines. |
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
