# Phase 9 benchmark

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
