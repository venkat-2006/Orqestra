# Orqestra rc.13 qualification evidence

The release candidate is `5568c9f77b788cffafd4ff8141551af8f1738f57`, which includes the final documentation, workspace and playground updates. The two matching Windows package builds produced `orqestra-1.0.0-rc.13.tgz` and `SHA256SUMS.txt` with SHA-256 `51258fa8abdd8c6336e15aa309b45b6be55ee7293643da34ca276761c5bbf585`. The archive stays private. [Exact candidate CI](https://github.com/venkat-2006/Orqestra/actions/runs/52958796874)

## Verification

- CI passed 53 unit and 29 integration tests, plus one each for Chromium, Firefox, WebKit, clean package installation, host-loss recovery and the production Compose image. It checked syntax in 182 JavaScript files, lint, types, offline starter definitions, both site builds and dependency audits. The audits and local working and staged secret scans reported zero findings. The Pages publication job skipped because the run did not require a fallback redeploy.
- Concurrent requests verified the owner bounds and isolation. Defaults allow 100 workflows and 25 unfinished managed executions per owner. Replaying an accepted receipt at capacity returns its existing execution. At capacity a new execution is refused, and a completion frees capacity. Historical unmanaged executions are excluded from this count.
- Crash and rollout tests use explicit fixture gates to verify the point of interruption, worker fencing, checkpoint recovery and uncertain HTTP action outcomes. Removing the artificial delay from the production log action preserved checkpoint shape and step output. The recovered local smoke persisted one successful checkpoint and replayed the same execution ID.
- Clean installation plus preflight took 4.254 seconds in the warm Linux CI environment. The automated onboarding exercise uses synthetic data and controlled upstream fixtures. Independent developer onboarding and verification against real providers remain open.
- The limits also bound new workflow definitions to 256 KiB and new managed step output to 1 MiB. These limits reduce per-item memory and storage pressure. Long-term execution, receipt and queue retention still needs a separately approved policy. The security checks exercised owner boundaries and authenticated local dependencies. They do not replace an independent security assessment.

## Isolated load

The orchestration implementation was unchanged between the measured `bf44f85` candidate and `5568c9f`. Measurements used a Windows x64 Intel i5-12450H host, 12 logical CPUs, about 15.7 GiB RAM, Node 24.2.0, disposable PostgreSQL and authenticated WSL Redis, with 5,000 synthetic history rows.

| Probe | Requests or load | p50, p95, p99 |
| --- | --- | --- |
| Overview API | 240 requests, 8 concurrent, 169.76 requests/s | 45.49, 67.85, 78.96 ms |
| History API | 120 requests, 12 concurrent | 67.91, 102.66, 329.11 ms |
| PostgreSQL count | Fixed history fixture | 1.87, 5.86, 7.25 ms |
| Manual idempotent requests | 20 concurrent, one execution | 108.44, 164.24, 166.14 ms |
| Signed webhook deliveries | 20 concurrent, one receipt | 96.78, 136.80, 139.33 ms |

| Workflow profile | Drain time | Peak waiting / active | Execution p50, p95, p99 |
| --- | ---: | ---: | --- |
| 24 five-step DAGs, two worker slots | 7.01 s at 3.42 jobs/s | 26 / 2 | 57, 222, 225 ms |
| 60 25-step DAGs, five worker slots | 9.93 s at 6.04 jobs/s | 60 / 5 | 291, 381, 585 ms |
| 12 100-step DAGs, worker terminated during load | 41.10 s | 12 / 10 | 887, 1,458, 1,458 ms |

The forced worker-stop profile drained 36.49 seconds after termination. Its peak active count includes abandoned leases awaiting recovery. All three batches completed without execution errors. For comparison, the same five-step profile with the artificial log delay took 78.86 seconds and had a 6.22-second p95 execution time. Sampled memory was 85.9 MiB API RSS, 74.8 MiB dispatcher RSS, 136 MiB maximum worker RSS and 2.05 MiB Redis used memory. The database fixture occupied 10.4 MiB with three sampled connections. Start conservatively with two worker slots and four-way step parallelism, then set capacity using representative workloads and a longer soak. These short synthetic runs establish neither an SLA nor multi-tenant cloud capacity.

## Browser performance

Three alternating Chromium measurements per version compared the packaged landing pages on the same Windows host:

| Window | Version | Performance | Accessibility | LCP | CLS | TBT |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Quiet host | rc.12 | 97 | 100 | 1.208 s | 0.00113 | 186 ms |
| Quiet host | rc.13 | 99 | 100 | 1.207 s | 0.00113 | 136 ms |
| Background release activity | rc.12 | 100 | 100 | 1.207 s | 0.00113 | 81 ms |
| Background release activity | rc.13 | 92 | 100 | 1.214 s | 0.00113 | 338 ms |

The quiet window met all landing targets. The background window missed the performance and blocking-time targets, with considerable variation across individual baseline and candidate runs. The final presentation changes added 6,174 bytes of initial CSS, while initial script and font bytes were unchanged at 4,564 and 53,200. The public OpenAPI index remains independently accessible and Scalar loads on demand.

In the isolated Windows Chromium dashboard, route-to-render medians were 29 ms for 10 steps (62, 21, 29 ms), 34 ms for 50 steps (33, 34, 37 ms) and 56 ms for 100 steps (68, 47, 56 ms). The assertion waited for the expected canvas nodes, including the trigger node. These measurements cover graph loading in an already open session.

## Archive recovery

The final archive restored in 30.383 seconds on the Windows test host and 5.133 seconds in Linux CI. In both cases the recovery probe verified the archive checksum, all fixture PostgreSQL fingerprints, the retained Redis job and restored vault access. It confirmed checkpoint and receipt continuity from a quiesced synthetic recovery point with dependency binaries already available. Machine provisioning, backup transfer and writes after the recovery point are outside the measured interval. No timed recovery objective is committed.

For local cutover, the authenticated PostgreSQL dump and Redis RDB had independent checksum and restore evidence. The rehearse-to-live check matched all original PostgreSQL rows across the audited tables, all 15 migration entries and 1,092 retained Redis jobs. After the one smoke execution, all original rows and jobs still matched. The one expected additional job completed, bringing the total to 1,093.

See [stable scope and owner gates](STABLE_RELEASE.md), [production operations](PRODUCTION.md) and [security limits](SECURITY.md).
