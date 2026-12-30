# Orqestra rc.3 design review

## Baseline

The rc.2 landing page placed its large headline above a small workflow visualization. In the documentation, mobile readers scrolled past the whole topic list to reach the article. Workspace metrics occupied separate, tall cards, and canvas positions reset when leaving the editor.

## First refinement

The new Convergence identity uses a distinct silhouette, citron on charcoal, and warm paper surfaces in light mode. The landing page puts the purpose and a convergence diagram side by side at desktop widths, then presents the interactive trace as a separate example. The feature narrative uses ruled sections and actual workflow states. The developer guide opens with the article on mobile and offers an accessible search dialog. [Brand assets and studies](BRAND.md)

## Second refinement

The second browser review tightened the mobile reference header and removed Scalar's external agent controls. Template miniatures now show actual dependencies. Workspace sections use a denser rhythm and the editor keeps its full node inspector available below the canvas on narrow screens. The execution explorer shows human-readable durations and expands the evidence for a selected step. Operations displays heartbeat age and a structured evidence summary above the copyable record.

Browser captures are intentionally local and ignored under `Orqestra/.previews/rc3-before`, `Orqestra/.previews/rc3-pass1`, and `Orqestra/.previews/rc3-final`. Only disposable test data appears in authenticated screenshots.

## Verification

Chromium covered all five public routes at the nine requested widths in both themes. The workspace browser journey verified responsive graph fitting, persistent dragging, DAG validation, execution and protected diagnostics. The final automated axe sweep reported zero selected WCAG 2.2 AA rule violations on the checked public screens in both themes. Firefox and WebKit remained unavailable for the run.

In the current machine's back-to-back mobile Lighthouse runs, rc.2 and rc.3 scored 70 and 69 for performance. LCP moved from 1.09 s to 0.96 s and CLS from 0.0033 to 0.00015. TBT varied from 4.11 s to 6.36 s, dominated by unattributed browser tasks in both traces. The older unloaded rc.2 test had 100 performance and 1 ms TBT. The rc.3 run scored 100 for accessibility, best practices and SEO. The landing shared runtime is about 77 kB gzip. The 1.24 MB gzip Scalar bundle loads only in the interactive reference. [Deployment verification](OPERATIONS.md#verified-100-rc3-cutover)

## rc.4 review

The first pass kept the Convergence mark and replaced the single-state hero diagram with a labeled success and failure comparison. Pre-rendering lets the page present the illustration and installation path before JavaScript. The editor gained focus mode, snapping, clear dependency highlighting and validated JSON/YAML edits. The workspace now connects the empty overview to a log template and a matching simulation.

The second visual pass found clipped execution node labels and a missing duration despite recorded timestamps. The node detail now truncates inside the canvas, the execution summary uses recorded time when needed, and a timing waterfall opens the exact checkpoint row. The visual timing uses persisted step intervals and omits unrecorded starts or finishes.

| Controlled Lighthouse mobile median | rc.3 | rc.4 |
| --- | ---: | ---: |
| Performance | 73 | 79 |
| LCP | 1.07 s | 1.23 s |
| CLS | 0 | 0.0010 |
| TBT | 1.72 s | 0.90 s |
| JavaScript requested, uncompressed | 262,212 B | 4,564 B |

Three alternating clean-profile runs per build shared one loopback server and the same throttling. TBT ranged from 1.24 to 1.85 s for rc.3 and 0.58 to 1.91 s for rc.4. Long-task records include unassigned tasks plus document layout and paint. In the median-TBT traces script evaluation fell from about 237 ms to 49 ms. All six runs scored 100 for accessibility, best practices and SEO. A separate synthetic PostgreSQL comparison over 5,000 owner-scoped execution rows measured median overview query execution of 2.42 ms for rc.3 and 2.81 ms for the richer rc.4 aggregation, over ten measured plans per build.

Chromium covered six public and sign-in routes across nine widths in light and dark themes. The axe sweep found no violations in the checked WCAG 2.2 AA rule set for those views. The isolated dashboard journey exercised both themes and the desktop, tablet and phone editor layouts. Firefox and WebKit binaries were unavailable. Screenshots and traces are local under `Orqestra/.previews/rc4-before`, `rc4-final` and `rc4-performance`.

The editor and execution evidence emphasize the selected step, its dependencies and recorded timing. The first-workflow and API documentation keep a single path from example to verification. [n8n](https://n8n.io/) · [GitHub Actions](https://github.com/features/actions) · [Temporal](https://temporal.io/) · [Stripe documentation](https://docs.stripe.com/) · [Scalar](https://scalar.com/)

## rc.5 workflow review

The workflow review places action labels and step identities alongside a short comparison context. Layout changes have a separate label. The panel collapses to one column on narrow screens. The parameter form discloses persistence before submission and displays declared defaults at the controls. The parameter reader has its own node glyph and the inspector links its behavior to declarations in the portable definition.

The first review used isolated desktop dark, phone light and tablet captures. In the second pass, category labels gained a distinct treatment, default values became persistent field help, and fitted nodes gained room for their connection handles at the canvas edges.

| Lighthouse mobile, three alternating runs per build | rc.4 | rc.5 |
| --- | ---: | ---: |
| Median performance | 100 | 100 |
| Median LCP | 1.210 s | 1.209 s |
| Median TBT | 42 ms | 23 ms |
| TBT range | 0–125 ms | 0–725 ms |
| Median CLS | 0.0010 | 0.0008 |
| JavaScript transferred as uncompressed resources | 4,564 B | 4,564 B |

All six runs scored 100 in accessibility, best practices and SEO. Both builds served the heading as the largest contentful element. The slow candidate run had a lower Lighthouse benchmark index than the other five runs, a roughly 1,008 ms recorded heading render delay, and multiple unattributed long tasks. Main-thread attribution recorded about 1,065 ms of style and layout and 31 ms of script evaluation in that run. These measurements show substantial variance and no material LCP change. They do not identify the cause of the unattributed work. Results and Chrome trace files are under `Orqestra/.previews/rc5-performance`.

Three warm Chromium navigations from the authenticated workflow list to a 40-step, five-layer editor fixture rendered all 41 graph nodes in 39, 61 and 41 ms during verification of the canvas resize change. This includes the owned workflow API fetch and the wait for node insertion. It is separate from the landing profile and has no matched rc.4 editor baseline. Review screenshots are under `Orqestra/.previews/rc5-first` and `Orqestra/.previews/rc5-final`.

Cross-browser checks require the requested viewport to be active before evaluating responsive fit. The documentation header can wrap at 320 pixels. Canvas fitting responds on the next animation frame. The playground updates its graph when checkpoint events change and preserves node geometry across status updates. A WebKit trace attributed repeated resize notifications to React Flow node measurements during the simulated run. The WebKit journey passed with the change and retained the assertion that no page errors occur.

## rc.6 layout review

The rc.5 baseline captured the marketing pages, workspace, workflow editor and operator screens in Chromium. At phone width the landing stacked two large execution illustrations ahead of the product sections. The overview stretched its mostly empty trend card to the height of the system panel, and the workflow inspector and minimap competed with the canvas. The first pass introduced common responsive gutters and section spacing, reduced empty canvas height for short graphs, aligned editor panels and controls, and brought the first mobile section closer to the hero. Baseline and updated captures are under `Orqestra/.previews/rc6-before` and `Orqestra/.previews/rc6-final`.

The second review spotted minimap cropping and a wrapped Remove control next to input defaults at tablet width. The minimap now receives its size through the graph component, input controls use predictable columns, and recent executions sit beside the system panel instead of below the tallest card. The Convergence identity and both existing themes are retained.

Three alternating local Lighthouse runs per release measured rc.5 and rc.6 median performance of 95 and 98, TBT of 266 and 151 ms, and LCP of 1.212 and 1.208 seconds. Landing JavaScript stayed at 4,564 bytes. TBT ranged from 35 to 1,257 ms for rc.5 and from 134 to 172 ms for rc.6. These lab results describe this run rather than a general latency guarantee. Traces and network logs are in `Orqestra/.previews/rc6-performance`.

The deployed review confirmed the phone navigation and its visible keyboard focus on the public site, and the compact graph, complete minimap and adjacent inspector on the native release. Three Lighthouse runs against public HTTPS measured median performance of 76, LCP of 1.258 seconds, and TBT of 1,040 ms. Accessibility scored 100 on all three runs. These public measurements used a separate run from the loopback comparison. A 40-step native fixture rendered all 41 graph nodes in 94, 112 and 119 ms after authenticated navigation in three runs. No prior editor build was measured with that fixture. Deployment screenshots and public traces are under `Orqestra/.previews/rc6-live`.

## rc.7 visual review

The rc.6 phone baseline placed two execution diagrams before the first product section. The second trace is shorter on phones, and the product section explains revision comparisons with a link to the guide. The workspace’s first comparison pass stacked full-width controls and stretched the restore button across the panel. The second pass pairs selectors on wider screens, stacks them at phone width, and aligns Restore with the comparison content. Side-by-side read-only graphs label changed steps and preserve recorded canvas positions.

The deployed review confirmed the Vercel site at nine viewport widths, both themes, direct route reloads, scenario sharing, JSON and YAML downloads, custom 404 and response headers. The private native journey verified real revision creation, comparison and restoration. Screenshots are under `Orqestra/.previews/rc7-live`.

Three alternating Lighthouse runs on GitHub Pages rc.6 and Vercel rc.7 measured median TTFB of 327 and 39 ms, LCP of 1,158 and 1,169 ms, and performance scores of 86 and 83. Accessibility scored 100 throughout and landing JavaScript stayed at 4,564 bytes. Blocking time varied from 122 to 1,324 ms on Pages and from 74 to 2,736 ms on Vercel. Most observed main-thread time was outside JavaScript evaluation, with large style/layout and unattributed costs. In the native editor, three warm navigations each measured median node insertion times of 35, 50 and 116 ms for graphs with 10, 50 and 100 steps plus the trigger. Pan, zoom and memory benchmarking remain open. [Follow-up](PRODUCT_IMPROVEMENTS.md#rc8-priorities)
