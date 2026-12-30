# Orqestra benchmarks

## rc.10 API index and onboarding

Three alternating Lighthouse runs per release used the same isolated loopback server and fresh browser profiles. The first rc.10 comparison scored 91 in every run versus 100 in rc.9. Traces showed that the endpoint list's largest text element was rendered after fetching the specification. The final public bundle includes compact OpenAPI summaries, so the index renders without fetching the specification. It loads full Scalar on request. Raw OpenAPI JSON remains independently available.

The final paired rc.9 scores were 92, 100 and 92. The corrected rc.10 scored 100 in all three runs. Median LCP was 3.31 s for rc.9 and 0.91 s for rc.10. Accessibility scored 100 for both. Initial JavaScript increased from 239.8 to 249.1 kB uncompressed, and the index removed a separate OpenAPI fetch. Optional Scalar still transfers about 1.25 MB compressed.

The clean-install CI browser fixture took 12.82 seconds from a ready instance to completion of the first successful workflow journey. It included sign-in, workflow authoring, persisted checkpoint inspection and operator checks. Installation time and first-time human comprehension were outside this measurement.

## rc.9 API reference and editor

Three alternating Lighthouse runs per release served the rc.8 and rc.9 public artifacts over the same loopback port with fresh browser profiles and Lighthouse's simulated mobile conditions. The performance scores were 32, 35 and 39 for rc.8 and 92, 92 and 100 for rc.9. The first launch attempt produced no report because Chrome's remote debugging port could not open inside the command sandbox. The successful comparison ran both versions under the same approved environment.

| Median or static measurement | rc.8 | rc.9 |
| --- | ---: | ---: |
| Lighthouse performance | 35 | 92 |
| Accessibility | 100 | 100 |
| Largest contentful paint | 26.60 s | 3.31 s |
| Total blocking time | 2.12 s | 4 ms |
| Uncompressed initial JavaScript | 4.42 MB | 240 kB |
| Uncompressed initial CSS | 346 kB | 7 kB |
| Initial fonts | 53 kB | 30 kB |

The rc.8 network waterfall loaded the full Scalar bundle before the contract, accounting for most bytes and JavaScript boot-up time. The rc.9 entry route reads local OpenAPI JSON for an endpoint index and requests Scalar JavaScript and CSS only after the reader opens the full reference. The full interactive bundle still weighs about 1.25 MB compressed.

Three Chromium route-to-node measurements per graph size used the live dashboard code on disposable services. Medians were 30 ms for 10 steps, 46 ms for 50 steps and 74 ms for 100 steps, excluding network outside the local service and including one additional trigger node. The rendering measurements did not reveal a bottleneck that justified a canvas rewrite.

Run the matched reference comparison from the package with `npm run perf:compare -- <rc8-public-artifact> reference`. Use `ORQESTRA_GRAPH_TIMING=1` with the isolated Chromium browser test for editor timings.

## Phase 9 backend benchmark

Run npm run benchmark from Orqestra/ using the same isolated PostgreSQL and Redis prerequisites as the integration suite. The harness rejects the recovered service ports and starts newly generated disposable services. It raises request budgets for the synthetic namespace only. It warms the API with 16 requests, issues 240 authenticated overview reads at concurrency 8, measures 30 serial SQL reads, and dispatches two separate bursts of 20 three-second log jobs. The harness fails if a workflow fails or does not finish.

One Windows x64 run used Node v24.2.0, native PostgreSQL 16, and WSL Redis on a laptop with 12 logical CPUs and 15.7 GiB RAM. The database contained 5,000 synthetic records plus the test executions.

| Measurement | Observed |
|---|---:|
| Authenticated overview read throughput | 773.87 requests/s |
| Overview client latency p50 / p95 / p99 | 9.81 / 14.43 / 17.38 ms |
| SQL count client latency p50 / p95 / p99 | 0.56 / 0.84 / 2.70 ms |
| SQL count server execution and cached blocks hit | 0.45 ms / 47 |
| Worker concurrency 2, elapsed and throughput | 31.07 s / 0.64 jobs/s |
| Worker concurrency 5, elapsed and throughput | 12.97 s / 1.54 jobs/s |
| Queue peak waiting / active at concurrency 2 | 18 / 2 jobs |
| Queue peak waiting / active at concurrency 5 | 15 / 5 jobs |
| Admission client p95 at concurrency 2 / 5 | 19.39 / 106.88 ms |
| End-of-run API / dispatcher RSS | 80.40 / 68.61 MiB |
| Worker RSS at concurrency 2 / 5 | 76.00 / 77.11 MiB |
| Redis used memory and PostgreSQL database size | 1.92 / 8.79 MiB |

Higher concurrency cleared this light workflow burst faster and showed a larger admission tail in the same run. These were warm localhost samples from a single machine, with no TLS proxy overhead, external HTTP actions, Redis persistence cost, network latency, or long-running saturation. Queue peaks were sampled at roughly 200 ms. RSS is a point-in-time reading. Results are capacity baselines for repeatable comparison, with no production SLA or scalability claim. Large per-user history may require a separately profiled indexing or aggregation change. This release did not add a database migration.
