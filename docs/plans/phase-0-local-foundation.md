# Phase 0 local foundation

Scope is §18 “Repository and local foundations”. Preserve both existing starters and the private backend environment file. No business schema, cloud stacks or generation.

1. Align three independent packages on Node 24 and pinned pnpm. Verify clean frozen installs before retiring npm locks.
2. Add isolated Compose Postgres and a local-only query test. Keep health and mock startup independent of credentials.
3. Separate app and listener, validate settings, test request IDs, sanitized errors and health.
4. Generate the OpenAPI health contract and frontend types. Check drift and run path-filtered local-only CI.
5. Run format, lint, typecheck, tests, builds and smoke checks. Record actual outcomes in SESSION_LOG and §20. Preserve unmet gates.

Baseline: clean main ahead one commit; Node 24.14.0 installed, pnpm 11.25.0 available. Docker Desktop daemon unavailable at configured socket. Changes are local and reviewable; recover by reverting individual foundation changes while preserving credentials and local volumes.

2026-12-08 — Completed locally. System Docker context provided isolated PostgreSQL. Clean copies of all three independent packages installed from frozen locks and passed format, lint, strict typecheck and build. Both contract outputs reproduced byte-for-byte. All four backend tests and a compiled HTTP smoke passed. Workflows parsed; hosted execution remains pending operator-controlled Git activity. Detailed commands and recovered failures are in SESSION_LOG.md. Stop at Phase 0.

2026-12-08 — Operator approved Node.js 26 LTS. The current local and CI pin is 26.14.0. See [the runtime ADR](../adr/0001-node-runtime.md) and SESSION_LOG.md for verification.
