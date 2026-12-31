# ADR 003 — Idempotency boundaries

**Status:** Retrospective record of the rc.13 implementation.

## Context

Duplicate client requests, duplicate queue delivery and ambiguous downstream HTTP
effects occur at different boundaries; a single key cannot prove all three.

## Decision

Keep a durable acceptance receipt scoped to the authenticated operation and
explicit inputs. Use deterministic queue job identity for dispatch. Permit
external HTTP replay only under the recorded, matching downstream contract,
within its replay deadline.

## Trade-offs

A single global deduplication mechanism would be less precise and could falsely
equate inbound acceptance with an external result. Separate mechanisms demand
more documentation and durable records. Receipts have no automatic expiration,
so storage growth and retention policy remain operational decisions.

## Evidence

[Manual receipt logic](../../Orqestra/src/modules/execution/manualIdempotency.js) ·
[HTTP policy](../../Orqestra/src/engine/actions/httpPolicy.js) ·
[Idempotency tests](../../Orqestra/integration/api-idempotency.test.js)
