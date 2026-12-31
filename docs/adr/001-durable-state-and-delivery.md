# ADR 001 — Durable state and delivery

**Status:** Retrospective record of the rc.13 implementation.

## Context

Accepting a workflow request spans durable state and job publication. A successful
database write followed by a failed queue publish must not silently lose the run.

## Decision

Store the execution snapshot and outbox intent in one PostgreSQL transaction.
Publish the intent through a separate dispatcher to BullMQ using deterministic job
identity. PostgreSQL remains the authoritative execution record.

## Alternatives and trade-offs

- Direct queue publication is simpler but leaves a cross-system failure window.
- A database-only queue avoids Redis but would require implementing and operating
  more delivery behavior in PostgreSQL.
- The outbox adds a process, storage and reconciliation overhead, but preserves
  committed acceptance through recoverable publish failures.

Queue retention and recovery evidence remain important. This is not an
exactly-once external side-effect guarantee.

## Evidence

[Execution admission](../../Orqestra/src/modules/execution/execution.service.js) ·
[Dispatcher](../../Orqestra/src/queue/outboxDispatcher.js) ·
[Dispatch integration test](../../Orqestra/integration/dispatch.test.js)
