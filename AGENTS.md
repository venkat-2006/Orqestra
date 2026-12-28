# Orqestra engineering guide

The Git root contains the project documentation. The CommonJS Node.js package is in `Orqestra/`. See [DEVELOPMENT_ROADMAP.md](DEVELOPMENT_ROADMAP.md) for the baseline architecture, approved scope, and phase gates.

- Use the existing Fastify, PostgreSQL, BullMQ, Redis, and Pino components. Keep changes focused and explain any new dependency.
- Scope workflow and execution operations to their owners. Validate configuration and untrusted inputs at the boundary. Keep credentials, raw upstream errors, and sensitive workflow data out of responses and operational logs.
- Treat queue delivery as at least once. Preserve execution state across process failures and acknowledge external effects only when supported by evidence.
- Use isolated PostgreSQL and Redis instances or in-process fakes for development tests. Never point tests or migrations at the recovered database. Get separate approval before applying schema changes there or restarting the running services.
- Preserve existing records, including the historical queued executions. Any historical disposition or replay requires explicit approval.
- Keep `.env` files, credentials, and the local reference transcripts out of Git. Check the diff and report verification limits before handing off a subphase.
- Complete one Phase 7.3 subphase at a time and wait for approval before beginning the next.
- For each approved subphase, review the changes, run all tests, and check staged files for secrets and unintended content. Create a descriptive local commit, push the development branch to GitHub, and verify that the remote ref matches the local commit. Never force-push or merge into `main` without explicit user approval.
