# ADR 004 — Private runtime and public static site

**Status:** Retrospective record of the rc.13 implementation.

## Context

Public product discovery and workflow simulation do not require access to owned
workflow data, credentials or execution infrastructure.

## Decision

Build a public static site with browser-local simulation and documentation.
Deploy the authenticated runtime separately with private defaults and protected
operator diagnostics. Cron, signed webhooks and provider features are opt-in.

## Trade-offs

A public shared runtime could simplify trials, but would require independent
tenant, identity, abuse, operational and recovery qualification. A static site
makes product exploration easier without promising a production hosted service.
Developers still need a private installation for actual durable execution.

## Evidence

[Vite build](../../Orqestra/web/vite.config.mjs) ·
[Hosting boundaries](../../HOSTING.md) ·
[Release gates](../../STABLE_RELEASE.md)
