# Contributing to Orqestra

This is a maintainer development guide. It does not establish an open-source license, permission to redistribute, or a public support commitment. The owner must resolve these before external distribution; see [stable release gates](STABLE_RELEASE.md).

## Before making changes

1. Read [AGENTS.md](AGENTS.md) for repository rules, [architecture](ARCHITECTURE.md) for current execution semantics, and [development](DEVELOPMENT.md) for local setup.
2. Confirm the change scope with the maintainer. Keep dependencies and changes focused; propose a separate scope for schema, runtime or recovered-host changes.
3. Use only isolated PostgreSQL and Redis instances or in-process fakes. Never run tests, apply migrations or replay historical jobs against the recovered database.
4. Follow the repository's Git policy: work on main by default, create a branch or pull request only when requested, and obtain owner approval before committing or pushing.

## Local checks

Run from the repository root:

```sh
git config --local core.hooksPath .githooks
cd Orqestra
npm ci
npm test
npm run lint
npm run typecheck
npm run syntax
npm run cli -- workflow check examples/log-workflow.yaml
```

The unit suite does not require running PostgreSQL or Redis services. For integration verification, install PostgreSQL 16 and Redis 7, configure the disposable runner as described in [DEVELOPMENT.md](DEVELOPMENT.md), then run `npm run test:integration`. Browser, release and recovery verification have additional prerequisites; the [CI workflow](.github/workflows/verify.yml) is the authoritative sequence.

From the repository root, check the actual diff, including new files:

```sh
git diff --check
node Orqestra/scripts/scan-secrets.js working
node Orqestra/scripts/scan-secrets.js staged
```

Review findings privately and use the [security guide](SECURITY.md) for historical scans and incident handling. Do not commit local configuration, provider credentials, database exports or raw evidence.

## Change review checklist

- Validate untrusted input at the boundary and preserve owner scoping.
- Treat queue delivery as at least once. Do not introduce silent replay of uncertain external effects.
- Add a focused regression test for behavior changes; update the OpenAPI document, CLI or SDK contract and affected examples when changing a public API.
- Add a new numbered migration when schema changes are approved; do not modify applied migrations.
- Update documentation and release notes to match actual behavior. Distinguish source checks, fixture verification and live deployment evidence.
- Report tests run, failures and untested paths. Obtain approval before any commit, push or deployed-service change.

## Reporting a suspected vulnerability

Do not post credentials, private workflow content or exploit details in public issues. Contact the repository owner through an agreed private channel. A dedicated security contact and response commitment have not yet been approved; [SECURITY.md](SECURITY.md) explains existing controls.
