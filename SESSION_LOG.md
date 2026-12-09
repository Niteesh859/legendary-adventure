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

### 2026-12-09 — Phase 2 input audit

Reviewed the task map text and three embedded diagrams, the SQL baseline, the Drizzle representation and the scenario seed supplied under assets/. Compared against §3.1, the identity and data model, and the Phase 2 and later acceptance gates. The task map and schemas use an earlier optional-project, single-file model. The approved Phase 2 foundation needs required project relationships, deletion lifecycle and tombstones, variant records, storage-account provisioning and quota constraints, and verified local issuer/subject identity. The task map also needs later-phase corrections for storage reservations, versioned HMAC, one active job per org, provider pause, fixed reconciliation deadlines and fenced recovery. The seed includes destructive TRUNCATE, stale scenario assumptions, and imports for an application DB shape the checkout has yet to implement.

| Check | Exit | Evidence |
|---|---:|---|
| psql -X -v ON_ERROR_STOP=1 against fresh PostgreSQL 17.7 with assets/schema_final.sql | 0 | All 14 tables applied in a disposable Docker container without networking |
| Same psql check with synthetic transaction and rollback | 0 | Reproduced four active jobs with no project and one asset whose project differed from its job within the same org |
| Backend TypeScript compiler, strict NodeNext, temporary inputs | 0 for schema.ts, 2 for seed.ts | Seed has extensionless relative imports and unresolved application wiring |
| drizzle-kit generate --dialect=postgresql --schema=./schema.ts --out=./migrations in temporary workspace | 0 | Generated DDL omitted the SQL-only triggers and key FKs and emitted incorrectly typed index operator classes |
| psql -X -v ON_ERROR_STOP=1 against the generated DDL in fresh PostgreSQL 17.7 | 3 | Rounded bigint identity maximum 9223372036854776000 rejected at line 11 |
| git diff --check | 0 | Whitespace validation |

Audit only. Supplied assets were preserved. Scenario seed was never executed. No live AWS or Neon access and no Phase 2 implementation. Next step is to reconcile the Phase 2 schema, API descriptors and local fixture plan with the approved specification before creating migrations.

### 2026-12-09 — Phase 2 and approved 15-day recycle bin

Reconciled the specification, local guide, rules and task map. ADR 0003 records optional projects, current asset placement distinct from original job project, WAV-only storage, four-record onboarding, and the 15-day recycle-bin deadline. The supplied assets remain available as historical references. Phase 2 records trash, independent and parent provenance, restoration and durable irreversible purge requests. Automatic expiration and physical purge execution are Phase 3 Worker work. Browser MP3 feasibility stays in Phase 5.

Changed the backend schema, generated and custom Drizzle migrations, restricted local database tools, adapted scenario seed, identity and organization/private library API, gateway and integration probes. Added the generated API definitions and client types, updated CDK object ARN patterns for immutable WAV keys, and extended backend CI. Local fixtures use synthetic prices and disabled deferred models. Seed preserves wallet/budget reconstruction, open-hold and designed-voice ownership checks. Destructive truncate was removed from the seed, with the separately verified Compose reset providing a clean target.

| Command or probe | Exit | Evidence |
|---|---:|---|
| drizzle-kit generate, generate --custom, check | 0 each on final configuration | Generated 15-table migration and tracked the custom integrity migration. Resolved the generator's bigint-default serialization failure with SQL literal defaults. |
| psql -X -v ON_ERROR_STOP=1 on fresh network-isolated PostgreSQL 17.7 | 0 | Both migrations applied. Counted 15 public tables and 22 non-internal triggers. |
| scripts/local up and scripts/local seed-scenarios | 0 each | Drizzle migration on the verified Phase 1B target, 14 historical mock jobs and preserved scenario self-checks. |
| pnpm --dir backend format:check, lint, typecheck, build | 0 each | Strict TS and normal backend scripts. |
| pnpm --dir backend test, test:lambda, test:integration, test:phase2 | 0 each | 3 unit, 2 bundle, 1 Phase 0 PostgreSQL, 2 Phase 2 PostgreSQL tests. The Phase 0 DB needed to be started after the first integration attempt returned connection refused. |
| scripts/local test | 0 | Emulator checks, authenticated bundled profile and project creation, and query forwarding. |
| scripts/local bootstrap-admin twice and signed original WAV probe | 0 | Bootstrap replay completed after correcting PostgreSQL's UUID/text inference. Local signed Range GET returned RIFF bytes. Synthetic probe object cleaned up. |
| LOCAL_QEMU_AARCH64 with scripts/local test-arm64 | 0 | 2 updated bundle tests passed in the pinned ARM64 Lambda image without networking. |
| pnpm --dir backend openapi, pnpm --dir frontend openapi, pnpm --dir frontend typecheck | 0 each | Generated YAML and frontend types. |
| pnpm --dir infra format:check, lint, typecheck, test, synth | 0 each | 7 assertions and credential-free strict Sydney synth. |

Cloud authentication, Neon and deployed IAM remain unverified. No live AWS calls or deployments. The approved local gate passes. Stop before implementing the revised Phase 3 plan.

Frontend auxiliary checks: lint, format:check and typecheck exited 0. The default frontend build exited 1 with Turbopack's local port permission error, including the elevated retry. The separate webpack probe exited 1 while parsing TypeScript showConfig. No frontend implementation changes were needed, and production frontend build evidence remains open.

Checklist correction after Phase 2 review. Marked the authentication implementation complete based on the recorded local signed JWT, adapter, authorization, request ID and CDK assertion evidence. Added a separate open acceptance item for live Cognito and API Gateway claim propagation. Aligned the authentication section with the approved Phase 1B gateway and its use of `jose`. Documentation only.

### 2026-12-09 — Phase 3 admission review

Started with the Phase 2 implementation and supplied references already modified or untracked. Preserved them and the existing local volumes. The [Phase 3 plan](docs/plans/phase-3.md) covers admission and the later dispatch, fenced execution and provider expense, WAV settlement and DLQ, and purge gates. Corrected three stale specification references to storage reservations, charged storage release and a mandatory stored MP3 to match §3.1 and ADR 0003.

Added the price policy, reservation table, compatible backfill, and immutable job admission guard in Drizzle migrations 0002–0003. The SQL functions commit the wallet, ledger and dependent rows together while keeping raw wallet updates out of the local runtime role. The routes reuse verified identity and the organization lock. The mock fixture estimates with UTF-8 input units and integer rounding. The job snapshot retains the chosen pricing version, all rates, units and the authorized hold. The local HMAC keyring records key versions across restarts. The historical scenario seed preserves existing fixture behavior and supplies matching reservation rows. Updated backend CI, the OpenAPI contract and generated client types.

| Command or probe | Exit | Evidence |
|---|---:|---|
| `scripts/local up` and `scripts/local test` | 0 each | Upgraded marked Phase 1B DB, started the mock fixture, tested the signed estimate and ineligible-job routes and passed the existing emulator, Worker wiring and audio probes |
| Isolated PostgreSQL 17.7 with `local-migrate.ts`, `local-pricing.ts` and `seed.ts` | 0 | Four tracked migrations applied to an empty DB and the scenario seed produced 14 jobs and 14 reservations |
| `pnpm --dir backend test` | 0 | 6 unit tests including integer rounding above JS safe-number range, normalized HMAC, and validation |
| `pnpm --dir backend test:phase3` | 0 | 6 real PostgreSQL 17.7 API/transaction tests, including grant and job rollback, concurrent replay, project and tenant checks, active and reconciliation caps, and key rotation after simulated erasure |
| `pnpm --dir backend test:phase2`, `test:integration`, `test:lambda` | 0 each | 2 Phase 2 and 1 baseline PostgreSQL tests, plus 2 native Lambda bundle smoke tests |
| `pnpm --dir backend format:check`, `lint`, `typecheck`, `build`, `exec drizzle-kit check` | 0 each | Backend source, tests and migration metadata checked |
| `pnpm --dir backend openapi`, `pnpm --dir frontend openapi`, `pnpm --dir frontend typecheck` | 0 each | Versioned API and generated client types verified |
| `pnpm --dir infra test`, `pnpm --dir infra synth` with a clean environment and AWS credential sources disabled | 0 each | 7 CDK assertions including exactly two Lambdas and strict no-lookup synthesis |
| `git diff --check` | 0 | Tracked diff whitespace check |

Initial local socket and listener attempts required scoped sandbox approval. Corrected the OpenAPI generator's header schema creation order and a missing import in the grant rollback test before rerunning. The existing tsx loader deprecation and CDK feature flag advisory still appear. The separate ARM64 execution probe and hosted CI were not rerun. The signed gateway smoke covered estimation and rejection, and successful financial writes were verified through Express using trusted claims and the separate runtime database role.

The local fixture is the only admission configuration used. Production financial role grants, SSM digest retrieval and deployment acceptance remain open. No cloud access, Neon mutations, paid inference, commits or pushes. The local DB and emulator remain running. Stop at admission for review before implementing post-commit dispatch.

### 2026-12-09 — Developer API guide

Added [the developer API guide](docs/api-developer-guide.md) and linked it from README.md, LOCAL_DEVELOPMENT.md, and the Phase 3 plan. The guide documents the implemented methods, authentication and pagination, request bodies and status codes, curl verification, and read-only SQL evidence. The scratch gateway uses a fresh local issuer so an existing accepted job in the seeded account cannot block the walkthrough.

- Extracted the Bash walkthrough from the guide, checked it with `bash -n`, and ran it on a fresh scratch issuer at port 5021 against the running local stack. Exit 0. Verified the zero-credit wallet, project archive and restore, stale authorization and insufficient credits, admin denial and grant replay, admission and job replay, cross-tenant denial, and the one-active-job limit. PostgreSQL showed one grant audit, one reserve ledger entry, one reservation, and the expected immutable evidence fields.
- Ran the guide's WAV probe with the existing historical fixture and local emulator. Exit 0. The signed range returned `RIFF`. The probe conditionally uploads the synthetic WAV and cleans up objects it creates.
- Checked the guide's relative links and ran `git diff --check`. Exit 0. The existing stack already supplied the documented prerequisites, so dependency installation and a fresh stack startup were not repeated. Source code, generated contract, and acceptance gates remain as recorded in the prior entry.

### 2026-12-09 — Phase 3 post-commit dispatch and repair

Started at `dd1fc0e` with a clean checkout. Before editing, reran backend format, lint, typecheck, build, 6 unit tests, 6 Phase 3 admission tests, 2 Phase 2 tests, 1 baseline PostgreSQL test, 2 Lambda bundle tests, the local emulator harness and OpenAPI drift verification. All exited 0.

Added Drizzle migrations 0004–0005 for the job-row cooldown and scoped database functions, post-commit API dispatch, the local SQS adapter, bounded accepted-job repair and overdue refunds through the scheduled Worker, and dispatch tests. Preserved the two Lambda entry points and existing queue. Local delivery is opt-in with a 60-second cooldown and five jobs per sweep group by default. A paused sweep still expires valid overdue admissions. Delivery and acknowledgment failures are recoverable from PostgreSQL. A late queue message may refer to an expired job. The pending claim milestone owns that state check. Updated the local runbook, API guide, plan, and checklist.

| Command or probe | Exit | Evidence |
|---|---:|---|
| `scripts/local up` | 0 | Applied the dispatch migrations and runtime grants to the marked Phase 1B database |
| `pnpm --dir backend test` | 0 | 7 unit tests |
| `pnpm --dir backend test:phase3` | 0 | 10 tests, including 4 new PostgreSQL 17.7 and emulator tests on an isolated database and queue. Verified post-commit visibility, early delivery, pause, overlap, safe redispatch and exact refund rollback |
| `pnpm --dir backend test:phase2`, `test:integration`, `test:lambda` | 0 each | 2 Phase 2, 1 baseline PostgreSQL and 2 Lambda bundle tests |
| `scripts/local test` | 0 | Signed gateway and existing AWS Emulator suite |
| Signed API on scratch gateway with dispatch enabled | 0 | One mock grant and job through the built API with the restricted runtime role. PostgreSQL recorded a confirmed emulator send |
| Fresh network-isolated PostgreSQL 17.7 and twice-invoked Worker bundle | 0 | Applied tracked migrations and local role grants. The first scheduled invocation released the hold and the second had no effect. Balance returned to 10 available and 0 reserved |
| `pnpm --dir backend format:check`, `lint`, `typecheck`, `build`, `exec drizzle-kit check` | 0 each | Code and migration checks |
| `pnpm --dir backend openapi`, `pnpm --dir frontend openapi`, `pnpm --dir frontend typecheck` | 0 each | Generated output matched the existing contract and client types |
| `pnpm --dir infra test`, `pnpm --dir infra synth` in a clean credential-free environment | 0 each | 7 CDK assertions and strict no-lookup synthesis with two Lambdas |
| `bash -n scripts/local` and `git diff --check` | 0 each | Shell syntax and tracked whitespace |

A unit check caught a mismatched sweep batch default during implementation. Aligned configuration and documentation, then reran the suite. Closed the scratch gateway after the send probe. Its synthetic job and emulator message are available for local review. The regular gateway retains paused sends by default. Live AWS, Neon, paid AI, hosted CI and ARM64 execution were outside this run. Next is fenced Worker claims and provider expense.
