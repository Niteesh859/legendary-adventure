# SESSION_LOG.md — implementation evidence (append only)

Canonical checklist: PROJECT_CONTEXT.md §18–19. Its §20 is a concise session index; this file provides detailed evidence. Preserve existing historical entries; append corrections rather than rewriting history. Do not paste secrets, raw creative input, tokens, signed URLs or private account IDs. Record only observed outcomes.

## Current handoff — 2026-12-07

- Status: planning/setup documentation only, no application code or cloud deployment verified. Source PROJECT_CONTEXT.md copied unchanged with approved project/artifact contract, two-function architecture and 136 unchecked implementation/acceptance items.
- Current focus: inspect actual repository, Phase 0 local foundation, then Phase 1 after gate/review. No active implementation plan yet.
- Unresolved: actual repository state, account quota/config, model IDs/rates/limits, credit denomination and approved budgets, ARM64 encoder measurements, retention/deletion policies, domains/OAuth setup and launch readiness. See specification for full list.
- Approvals: no live paid calls, deployments, production modifications or Git commits/pushes authorized by this setup pack.
- Evidence: document creation only; no tests, build, DB migration, Codex CLI execution or provider calls run.
- Next: use PROMPT.md initial implementation prompt.

---

## Session template (copy for each work session)

### YYYY-MM-DD HH:mm UTC — [phase/task]
- Operator request / approved scope:
- Starting branch/commit and existing changes (if observed):
- Specification checklist items addressed:
- Active plan / ADR links:
- Files changed and purpose:
- Implementation summary / invariants preserved:
- Commands and evidence:

| Command / working directory | Exit code | Result / test count / evidence |
|---|---|---|
| [actual command] | [actual code] | [actual result; not run if unavailable] |

- Verified completed tasks (also update §18–19):
- Incomplete tasks / skipped tests and why:
- New findings, assumptions, risks or conflicts:
- External actions/approval status (record exact scope, no secrets):
- Next smallest actionable step:
- Ending Git state / commit if authorized and actually created:

Add a brief summary row to PROJECT_CONTEXT.md §20. Keep the plan consistent with reality; do not turn this template into a claimed test result.

### 2026-12-08 — Phase 0 repository and local foundations

- Started on main at b864d99, one commit ahead of the locally recorded upstream, with no pre-existing tracked edits. Operator authorized Phase 0 only. Preserved private backend/.env without reading or changing it.
- Changed root developer config, README and Compose; backend app/server/config/logging/errors, health schema/generator, tests and tooling; frontend system-font layout, generated contract types and tooling; infra TypeScript package; two path-filtered CI workflows, OpenAPI document, active plan and canonical progress. Replaced both npm lockfiles after verifying pnpm replacements. No deployment, remote database access, live provider call or Git history change.
- Used Node 24.14.0 and pnpm 11.25.0. Explicit per-package native build approvals cover esbuild in backend and the frontend native dependencies. ESLint 9.39.1 satisfies the frontend plugins' peer ranges; registry marks that major unsupported. Revisit when plugins support a maintained common version. No approved provider budget. Production access, deployment, commercial pricing, region/account limits and retention decisions remain open.
- Verification from fresh temporary package directories excluded node_modules, build output and environment files. For each of backend, frontend and infra: pnpm install --frozen-lockfile, pnpm format:check, pnpm lint, pnpm typecheck and pnpm build all exited 0. Both backend and frontend pnpm openapi exited 0; cmp of docs/openapi.yaml and frontend/src/api/generated/schema.ts against the regenerated outputs each exited 0. Frontend pnpm peers check exited 0.
- docker compose config --quiet exited 0. docker --context default compose --env-file /dev/null up -d --wait postgres exited 0, local service healthy on loopback port 55432. Backend pnpm test exited 0 (3 tests); pnpm test:integration exited 0 (1 real PostgreSQL query). Compiled node backend/build/server.js plus curl --retry 8 --retry-connrefused --retry-delay 1 -fsS http://127.0.0.1:5000/health exited 0 and returned {"status":"ok"}. Smoke listener stopped; local development database left running.
- Initial default Docker Desktop socket unavailable; system engine worked. Initial pnpm install required registry/store access and explicit esbuild build permission. Supertest and Turbopack socket binding were restricted in sandbox and passed on the authorized retry. Corrected initial format and frontend ESLint peer mismatch before clean verification.
- Both workflow files parsed with the yaml package and their push/PR filters include the shared contract. git diff --check exited 0. Hosted GitHub Actions not run locally. Phase 0 §18 complete; §19 business and cloud acceptance remains unchecked. Next action is operator review. Phase 1 requires a separate assignment.

### 2026-12-08 — Neon development connection

Operator requested development connectivity using backend/.env. Added backend db:check and dev:neon scripts and documented setup. The pooled URL is preferred. TLS verifies the server; the probe issues only SELECT 1 and closes. Initial sandbox DNS restriction and dual-stack timeout were resolved with authorized network access and IPv4-first resolution. pnpm --dir backend dev:neon verified Neon, started Express, and returned HTTP 200 from /health before intentional smoke-test shutdown. Backend format:check, lint, typecheck, build and git diff --check exited 0. The isolated integration test still targets Compose. No migrations or Phase 1 resources.

### 2026-12-08 — Node.js 26 LTS runtime

Operator approved upgrading the project from Node.js 24 to 26. Updated .nvmrc, package engines, Node type pins and pnpm locks for backend, frontend and infra, plus AGENTS.md, README.md, PROJECT_CONTEXT.md and the Phase 0 plan. Existing CI workflows read the new .nvmrc pin. ADR 0001 records the choice of managed nodejs26.x for both planned ARM64 Lambdas.

Under Node.js 26.14.0 and pnpm 11.25.0, install and install --frozen-lockfile, format:check, lint, typecheck and build passed in all three packages. Backend unit tests passed 3/3 and isolated PostgreSQL integration passed 1/1. Both OpenAPI generators passed and cmp confirmed identical output. Node emitted DEP0205 from the tsx loader during backend OpenAPI generation. Existing frontend/infra ESLint and Drizzle Kit transitive install deprecations also remain. Hosted CI and Lambda execution remain unverified. No cloud changes.

### 2026-12-08 — Phase 1 local AWS foundation

- Operator assigned Phase 1 only with AWS deployments and mutations reserved for the operator and explicit approval required before agent read-only AWS calls. Started at `b909da6` with Phase 0 documentation and package changes already in the working tree; preserved that work and the private environment files. No AWS access, remote provisioning, secret reads or changes, paid AI, commits or pushes.
- Added the [Phase 1 plan](docs/plans/phase-1-aws-foundation.md), pinned CDK and Lambda bundling dependencies, two backend entry points with bundle tests, Sydney CDK constructs and assertions, local-only CI steps, and the [operator handoff](infra/README.md). Updated the root README and canonical status.
- Synthesized the Express API and fail-closed Worker on ARM64 Node 26, private retained S3, SQS and DLQ, Scheduler, scoped IAM/SSM and CloudWatch/SNS. Queue mappings and Scheduler are paused by default. The dev Scheduler smoke logs a wiring event. The actual maintenance heartbeat and custom job/accounting metrics need later worker code. Version-pinned Google federation uses a Secrets Manager dynamic reference because the Cognito identity provider does not support Parameter Store secure dynamic references. Runtime database/provider/digest secrets use environment-scoped SecureString paths and a scoped KMS key. Optional GitHub role uses environment-bound OIDC.
- Verification used Node 26.14.0 and pnpm 11.25.0.

| Command | Exit | Evidence |
|---|---:|---|
| `pnpm --dir backend install --frozen-lockfile`, `pnpm --dir infra install --frozen-lockfile` | 0 each | Pinned locks install |
| `pnpm --dir backend format:check`, `lint`, `typecheck`, `build` | 0 each | Includes Lambda entry points |
| `pnpm --dir backend test:lambda` | 0 | 2 bundled handler tests |
| `pnpm --dir infra format:check`, `lint`, `typecheck` | 0 each | CDK sources and assertions |
| `pnpm --dir infra test` | 0 | Builds infra with `tsc`; 7 CDK assertion tests |
| `pnpm --dir infra synth` with credentials and metadata disabled | 0 | `cdk synth --no-lookups --strict --quiet`; Sydney dev assembly, two assets, no unresolved lookups; a second synth with a synthetic production account and optional Google/OIDC configuration also passed |
| `docker compose config --quiet`; `docker --context default compose --env-file /dev/null up -d --wait postgres` | 0 each | Existing isolated PostgreSQL healthy |
| `pnpm --dir backend test`, `pnpm --dir backend test:integration` | 0 each | 3 unit and 1 local PostgreSQL integration tests |
| `pnpm --dir backend openapi`, `pnpm --dir frontend openapi` | 0 each | SHA-256 unchanged for both generated outputs |
| Workflow YAML parse and CDK assembly inspection | 0 | Verified new CI steps, region, no missing lookup context and retained S3 TLS policy |
| `git diff --check` | 0 | No whitespace errors |

- Recovered sandbox pnpm store, Docker socket and Supertest listener restrictions with scoped approvals. Corrected the initial OAuth assertion to verify the CloudFormation resource reference and used the adapter's named export for NodeNext type checking. CDK reported unset optional feature flags and the existing backend OpenAPI loader deprecation still appears.
- Left the composite §18 identity/configuration, quotas, Neon, spend and cloud deployment items open and §19 untouched. Live dev quotas, deployment and smoke tests, Google configuration, actual AWS budget/estimate, direct Neon TLS and hosted CI are unverified. The operator can now run the dev preflight documented in the handoff. Phase 2 was not started.

### 2026-12-08 — Phase 1B local-first environment

Owner approved local development before cloud deployment. Existing Phase 1A stack and operator runbook preserved. Added local Compose and CLI, SDK and JWT harnesses, generated WAV fixture, FFmpeg probe, CI steps, ADR 0002, local runbook and revised phase roadmap. No application schema, remote credentials, cloud access or paid inference. Local packages/images were obtained from public distribution endpoints.

Owner-reported AWS evidence: account access available, operator IAM user and permissions configured, access keys generated, local CLI configured, STS identity verified, account ID and IAM ARN obtained. Exact IAM permissions unreviewed. Reported concurrency 400 total and 400 unreserved. FilmAssetsDevToolkit absent. Budgets named Flim-assets-monthly (USD 15) and My Monthly Cost Budget (USD 25) exist. Notification thresholds, recipients and scope unverified. Regional pricing, execution policy, bootstrap, app deployment, SSM provisioning, Cognito/Google and real smoke tests are deferred. No identity values or credential material recorded.

| Command | Exit | Evidence |
|---|---:|---|
| scripts/local up, reset, seed twice, tick, poll, test, down | 0 each | Isolated lifecycle, served health, PostgreSQL 17, signed JWT rejection, CORS, deterministic WAV/real MP3, TLS SDK endpoints, SecureString/secret, SNS to scoped SQS capture, immutable S3 and signed ranged GET, failed Worker retry and DLQ redelivery; scoped project shut down |
| LOCAL_QEMU_AARCH64 pointing at extracted distro binary, scripts/local test-arm64 | 0 | 2/2 actual bundle tests inside the ARM64 AL2023 Lambda Node 26 image with networking disabled |
| pnpm --dir backend install --frozen-lockfile, format:check, lint, typecheck, build, test:lambda, test, test:integration | 0 each | 2 native bundle, 3 unit and 1 real isolated PostgreSQL regression tests passed |
| pnpm --dir infra test, pnpm --dir infra synth | 0 each | 7 CDK assertions passed and strict no-lookup Sydney synth passed |
| git diff --check | 0 | Tracked changes pass whitespace check |

Initial internal bridge did not publish host ports, resolved with a loopback HAProxy service. SNS capture needed the topic-scoped queue resource policy. Native cross-architecture Docker execution initially failed with exec format error; explicit static QEMU worked without host registration. Hosted CI, real IAM/KMS behavior, managed scheduling/auth/notification delivery, actual Neon settings and production encoder benchmarks remain unverified. No commits or pushes. Next is review before a separate Phase 2 assignment.
