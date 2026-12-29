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
