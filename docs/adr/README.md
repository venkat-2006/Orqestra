# Architecture decision records

These retrospective records summarize design choices visible in the rc.13 source
and technical roadmap. They are not a claim that the original decision process
or alternatives were historically documented. Use the linked implementation
and engineering evidence to review each trade-off.

| Record | Decision |
|---|---|
| [001](001-durable-state-and-delivery.md) | PostgreSQL as durable state, Redis/BullMQ as delivery |
| [002](002-checkpoint-recovery.md) | Checkpoints and fenced claims instead of whole-workflow replay |
| [003](003-idempotency-boundaries.md) | Separate inbound, delivery and external-effect idempotency |
| [004](004-deployment-boundary.md) | Private runtime, separately hosted public static surface |

See [architecture](../../ARCHITECTURE.md), [roadmap](../../DEVELOPMENT_ROADMAP.md)
and [stable release gates](../../STABLE_RELEASE.md).
