# ADR 002 — Checkpoint recovery and fenced writes

**Status:** Retrospective record of the rc.13 implementation.

## Context

A worker can exit while a workflow is executing or lose ownership of a job.
Replaying the full graph may repeat completed actions; a stale worker may also
attempt to overwrite evidence.

## Decision

Persist step evidence in PostgreSQL and claim managed executions with expiring,
renewable worker leases. Verify the claim on durable writes. Resume confirmed
successful checkpoints on eligible redelivery.

## Trade-offs

Whole-graph retries would be simpler, but could repeat effects and waste work.
Checkpoints increase durable writes and storage; lease handling introduces
additional failure modes to test. A fence cannot undo an external call that
already started. An ambiguous external effect remains uncertain unless the
downstream replay contract allows safe recovery.

## Evidence

[Managed DAG executor](../../Orqestra/src/engine/dag/managedExecutor.js) ·
[Checkpoint integration test](../../Orqestra/integration/checkpoint.test.js) ·
[Failure policy](../../Orqestra/src/reliability/failurePolicy.js)
