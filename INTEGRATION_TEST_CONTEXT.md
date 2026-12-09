# Integration test context

Snapshot taken on 2026-12-09 from branch `main`, commit `7477d336eff571d91104ac48f25080d491f33f3f` (`local env setup, infra setup init code`), including the working tree. The executable backend reaches local Phase 3 admission. It can commit a job and credit reservation. Generation dispatch, execution, settlement and physical purge are future milestones. This packet provides evidence for designing integration specifications later.

## Source authority and packet index

1. `PROJECT_CONTEXT.md` is the approved product and architecture specification. §3.1 and ADR 0003 govern nullable project links, independent placement, immutable WAV, recycle bin and erasure. §18–20, the Phase 2 and 3 plans, and `SESSION_LOG.md` establish phase scope and historical evidence. ADR 0001 selects Node.js 26. ADR 0002 establishes local-first AWS emulation and operator approval. Root `AGENTS.md`, `RULES.md` R1–R6, `PLANS.md` and the nested frontend instructions govern implementation.
2. `docs/openapi.yaml` is the versioned current API interface. Express registration and runtime errors establish observed behavior. Installed schema comes from `backend/drizzle` and corresponding reviewed role setup. The Drizzle TypeScript schema models the installed tables but omits some SQL-only guards.
3. `docs/phase-2-task-map.md` reconciles the older task maps with the approved contract. The supplied `assets/schema_final.sql`, `assets/schema.ts`, `assets/seed.ts`, and `assets/lambda-task-maps.docx` describe an earlier design. Historical handoffs and PDFs referenced in §21 are superseded on conflicting points. The Word unit spec and `unit_tests/DECISIONS.md` document the authored expectations. Conflicts need an explicit resolution before using these expectations as integration oracles.

| Supplemental Markdown | Content |
|---|---|
| [Unit evidence](docs/testing/integration-context/unit-evidence.md) | All 37 sections, exact case IDs and assumed functions, dependency and assertion index, every original unreachable block and assumption, confirmed decisions and helpers |
| [Database definitions](docs/testing/integration-context/schema-evidence.md) | Four full migrations, migration journal, Drizzle schema, runtime transaction helper, local role setup and both executable seeds |
| [API implementation](docs/testing/integration-context/api-evidence.md) | Exact registration, DTOs, SQL, guard conditions and implementation excerpts with source line numbers |
| [OpenAPI contract](docs/testing/integration-context/openapi-evidence.md) | Complete versioned wire interface including request and response schemas, statuses, headers and declared validations |
| [Workflow and task-map evidence](docs/testing/integration-context/task-map-evidence.md) | Approved §3.1 and §§8, 10–13 excerpts and historical Word task-map contracts including illustrative Worker parameters |
| [Workflow and lifecycle analysis](docs/testing/integration-context/workflows.md) | Present and approved future transactions, failure checkpoints, finance, concurrency and recovery |
| [Runtime and infrastructure evidence](docs/testing/integration-context/runtime-evidence.md) | Worker entrypoint, AWS configuration, auth, alarms, local gateway, package scripts and CI |
| [Boundary and gap inventories](docs/testing/integration-context/inventories.md) | Integration interfaces and consolidated coverage areas with unit cross-references |
| [Decision review](docs/testing/integration-context/decisions.md) | Q01–Q37 and cross-cutting conflicts, recommended readings and approval needs |

The Word architecture drawings show Gateway → four API checks → route, three Worker triggers → separate paths, and Vercel/browser/Cognito → API → PostgreSQL/SQS → Worker → provider and S3. The approved flow still has two Lambdas, one Scheduler and Neon as database authority. The original diagrams include the planned dispatch and Worker pipeline, Cognito email lookup and broad provider/service targets. The current implementation status below governs executable coverage.

## Snapshot and verification evidence

| Component | Status | Evidence and limits |
|---|---|---|
| PostgreSQL foundation | IMPLEMENTED | Sixteen public application tables across 0000–0003, two generated DDL and two custom SQL files. Local PostgreSQL 17.7 with marked volume and restricted runtime. |
| Repositories and query layer | PARTIALLY_IMPLEMENTED | Inline parameterized `pg` queries and SQL functions. Identity, membership, projects, read-side assets/jobs/balance, mock pricing, replay, grant and reservation exist. Worker and finance settlement queries are planned. |
| Middleware and API handlers | PARTIALLY_IMPLEMENTED | Verified claim consumption, onboarding, org and admin auth and current route table below. No application ledger, catalog, model toggles, admin pricing or general asset placement endpoint. |
| Express and Lambda adapter | IMPLEMENTED | Express 5 and serverless-express, API Gateway v2 shape and synthetic signed gateway covered locally. Live delivery evidence pending. |
| AWS adapters / bootstrap | PARTIALLY_IMPLEMENTED | API single-parameter SSM database load, `pg` pool and S3 WAV presigning. Harness exercises AWS SDK primitives. App SQS dispatch and Worker storage/provider/SSM bootstrap are planned. |
| Mock generation provider | PLANNED | Mock pricing and fixture model support admission only. |
| Worker orchestration and steps | PARTIALLY_IMPLEMENTED | One native handler validates trusted trigger shape and distinguishes sources. Scheduler returns `wiring_only`. Known main/DLQ records throw disabled errors. No claim, paid authorization, output persistence, settlement or real DLQ processing. |
| Scheduled maintenance | PLANNED | Scheduler definition and event routing exist. Six checks and their orchestration have no executable implementation. |
| Gemini TTS | PLANNED | No real adapter or external contract results. |
| Voice Design and OpenRouter SFX/BGM | DEFERRED | Model capability and pricing require later validation. Historical tables/checks and fixtures do not activate these features. |
| Storage quota/accounting and mandatory persisted MP3 | REMOVED | §3.1 and ADR 0003 choose verified single WAV plus manifest, operational monitoring and feasibility-gated browser MP3. |
| Infrastructure deployment | UNKNOWN | Local CDK assertions and synth recorded. Operator reported preliminary account setup in the log. No verified deployed dev acceptance, live Cognito claim propagation or production readiness in this snapshot. |
| Authored unit snapshot | IMPLEMENTED | Test source authored. 37 sections, 460 distinct case IDs, 470 test declarations, 761 expanded code runs. The Word totals are 37/460/760. The extra source run is the PA-12 assertion that exactly one adapter exposes `deleteVoice`. Full pass and execution are UNKNOWN for the snapshot. |
| Existing foundation/admission checks | IMPLEMENTED | Separate suites reported passing in the latest Phase 3 log. Counts below. |

The authored suite currently lives at `backend/tests/unit/unit_tests`. The README and decisions assume root placement. Imports like `../../backend/src/api/middleware/readCaller.js` from its `api/` directory resolve into `backend/tests/unit/backend/src/…`. Even correcting that relative depth would leave the proposed factory layout absent. Package ancestry now reaches `backend/node_modules`. The standalone Vitest config sets root to its own directory and only includes its API and Worker directories. The main backend test command scans `tests/unit` and strict typecheck includes all tests, so the untracked snapshot can affect current checks. Earlier log entries do not establish current aggregate suite success. `DECISIONS.md` records that the authored tests were unrun, with unresolved imports during typechecking. This inspection used static source counts and exercised no test runner or live services.

`SESSION_LOG.md`, Phase 3 admission review, records exit 0 for `pnpm --dir backend test` (6), `test:phase3` (6), `test:phase2` (2), `test:integration` (1), `test:lambda` (2), and `pnpm --dir infra test` (7). It also records successful fresh four-migration PostgreSQL, scenario seed (14 jobs/14 reservations), signed local gateway/emulator, backend formatting/lint/typecheck/build, Drizzle metadata check, generated OpenAPI/types and strict synth. The older Phase 2 ARM64 bundle smoke passed both cases and was not rerun in the last milestone. Hosted CI, real AWS and paid provider outcomes are unverified.

<details>
<summary>Starting working tree (Git porcelain)</summary>

```text
 M .github/workflows/backend-ci.yml
 M AGENTS.md
 M LOCAL_DEVELOPMENT.md
 M PLANS.md
 M PROJECT_CONTEXT.md
 M RULES.md
 M SESSION_LOG.md
 M backend/local/gateway.mjs
 M backend/local/run.mjs
 M backend/package.json
 M backend/scripts/generate-openapi.ts
 M backend/src/app.ts
 M backend/src/handlers/api.handler.ts
 M docs/openapi.yaml
 M frontend/src/api/generated/schema.ts
 M infra/README.md
 M infra/src/platform-stack.test.ts
 M infra/src/platform-stack.ts
 M local/compose.yml
 M scripts/local
?? assets/
?? backend/drizzle.config.ts
?? backend/drizzle/
?? backend/scripts/local-admin.ts
?? backend/scripts/local-migrate.ts
?? backend/scripts/local-pricing.ts
?? backend/scripts/local-target.ts
?? backend/scripts/seed.ts
?? backend/src/common/
?? backend/src/database/
?? backend/src/modules/
?? backend/src/phase2/
?? backend/tests/phase2/
?? backend/tests/phase3/
?? "backend/tests/unit/Unit Test Specifications.docx"
?? backend/tests/unit/admission.test.ts
?? backend/tests/unit/unit_tests/
?? docs/adr/0003-optional-projects-wav-retention.md
?? docs/phase-2-task-map.md
?? docs/plans/phase-2.md
?? docs/plans/phase-3.md
?? local/mark-phase2.sql
```

</details>

## Tenant and SQL contract

All 16 tables, exact columns and types, defaults, check expressions, PK/FKs, index predicates, cascades and triggers are in the database appendix. DDL uses text plus checks for enum-like states and btree with default operator classes. Most FKs are NO ACTION, with the same-org pairs and deferred relationships shown in the SQL. RLS is deferred. Tenant filtering depends on Express membership, scoped SQL and composite constraints together.

| Table | Main integration contract |
|---|---|
| `organizations` | PERSONAL/TEAM, active flag and fixed kind. Current app creates PERSONAL only. Actual schema models ownership via home users and membership guards. |
| `users` | Unique `(issuer, auth_sub)`, one home org via `users_org_uq`, active flag, home-org PERSONAL trigger and deferred home-membership FK. Email is nullable. |
| `memberships` | Composite org/user identity; role/status checks, personal org membership guard, active user/org required in API. |
| `platform_admins` | Independent active admin row referencing user, controlled bootstrap. |
| `projects` | Creator membership FK and `(id,org_id)` tenant key; active-only unique `(org_id,lower(name))`; prior state, timestamps and purge due index; terminal tombstone guard. |
| `jobs` | Per-requester idempotency within org; nullable same-org project, creator membership, price and version FKs. One ACCEPTED/PROCESSING job per org via partial unique index. Current-attempt link via immediate composite FK. Snapshot and normalized input erasure guards. Deadline/lease/state shapes constrain rows. |
| `job_attempts` | Job FK, composite attempt/job identity, budget month link, phase and expense shape checks. Used by future Worker. |
| `credit_accounts` | Org wallet, nonnegative available/reserved and numeric total bounded to signed BIGINT. |
| `credit_reservations` | One per job, same-org FK, positive authorized amount, status/settled amount shape. Backfill 0003 selects only histories with matching ledger evidence. |
| `credit_ledger` | BIGINT identity, global operation key, append-only row and sign/actor checks; one reserve and one SETTLE/RELEASE per job via partial unique indexes. |
| `pricing_rules` | Unique service/model, immutable identity dimensions, enablement mutable. |
| `pricing_rule_ledger` | Unique rule/version, append-only, rate/billing-unit checks and versioned estimation policy. Effective time used by price selection. |
| `platform_budgets` | UTC month model and nonnegative BIGINT monetary counters. Shared exposure admission and reconciliation still planned. |
| `provider_controls` | Provider PK and enablement, updated-by record. Admission locks enabled mock row, operational pause route is planned. |
| `assets` | One asset per job, optional independent same-org project, matching attempt/job, WAV-related metadata and lifecycle check/guard. Legacy voice shape remains in schema. Current public library is audio only. |
| `admin_audit` | Append-only identity PK, actor, action, target, reason, correlation, details. |

Actual `pg` queries use explicit casts to text for exposed BIGINT values. Drizzle uses `mode: "bigint"`; JavaScript `number` cannot preserve values above 2^53−1. SQL BIGINT maximum is 9,223,372,036,854,775,807. Integer rates, estimates and balances follow the math and limits in the workflow appendix. PostgreSQL constrains shape and uniqueness. Org-lock coordination, active membership and state transition policy require application cooperation. In particular, the reconciling count is an application read under an org lock. The database currently has no Worker fence transaction or general job transition graph trigger. Likewise, append-only triggers and partial ledger uniqueness protect stored records while atomic balance/ledger/reservation agreement requires a transaction across all rows.

The reference SQL contains a multi-active-job trigger; installed migrations use the partial unique index with one active job. The historical Drizzle input had number-mode money and a rounded identity bound. No historical generated DDL should be used as the installed oracle. The new executable seed checks an empty marked DB and writes synthetic histories, including schema-compatible deferred voice records. It does not upload matching audio. The local price seed enables `mock-tts-v1` with `mock-narrator` and seeds effective policy/version. The custom migration SQL and current seed are included verbatim in the database appendix.

## Repository and persistence functions

| Function and source | Tables, locking and result |
|---|---|
| `createPool(connectionString: string)`, `transaction<T>(pool, run)` in `backend/src/database/client.ts:3–33` | Pool max 4, connect timeout 3 s, per-statement timeout 5 s. One checked-out client, BEGIN, callback, COMMIT or ROLLBACK. Discard connection on rollback failure. No isolation override, so cluster default (normally READ COMMITTED). |
| `onboard(pool: Pool, issuer: string, sub: string): Promise<User>`, `phase2/api.ts:41–78` | Lookup by issuer/sub. Four transactional inserts org → user → OWNER membership → zero account. On specifically `users_identity_uq`, rollback then re-read winner. Other errors propagate. No default project or network identity lookup. |
| `membership(db: Query, org: string, user: string, lock = false)`, `phase2/api.ts:80–93` | Join memberships, organizations and users by org and user, all active and PERSONAL. Optional preceding org `FOR UPDATE`, plus `FOR SHARE OF u`. An absent match yields 403. |
| `listing(table, trash)`, `list(db, table, org, req, trash = false)`, `phase2/api.ts:95–138` | Tenant rows ordered `created_at DESC,id DESC`, strictly earlier tuple by same-org cursor row, fetch limit+1, emit last returned UUID when more. `project_id=unfiled` checks NULL; concrete filter uses project UUID text. Missing same-org cursor produces empty page. Standard visible projects active/archived, assets active audio with accessible project (or unfiled), jobs all statuses. |
| `projectAction(db, org, id, action)`, `assetAction(db, org, id, action)`, `phase2/api.ts:140–254` | Tenant target `FOR UPDATE` under owner org lock; verify lifecycle, update target and eligible children with parent provenance, or 404/409. Current return is void; HTTP success follows commit. |
| `phase2(options: Phase2Dependencies)`, `phase2/api.ts:256–522` | Inline router. `mutation<T>(locals, run)` lines 307–319 requires owner in the transaction. Details and updates use tenant predicates and return at most one row. Admin account update commits target state plus audit. |
| `requireActiveProject(db, org, project?)`, `priceRequest(db, request)`, `estimateJob(db, org, request)`, `modules/jobs/admission.ts:18–54` | Optional lookup `FOR SHARE`; missing/deleted/wrong org 404, nonactive 409. Select one highest-version row from enabled mock TTS pricing rule joined to ledger with effective time `<= statement_timestamp()`. Missing or invalid snapshot 503. Returns quote with no writes from estimator. |
| `admitJob(db: PoolClient, identity: JobIdentity, request: AdmissionRequest, config: AdmissionConfig)`, `modules/jobs/admission.ts:56–188` | Under org lock, read scoped idempotency and reservation, verify HMAC before current eligibility, then project/capacity/provider/price. Insert one job then call `reserve_job_credits` in same transaction. Replay returns current status and settlement, never reserves again. |
| `manualCreditGrant(db: PoolClient, input: {org, actor, key, credits, reason, requestId})`, `modules/credits/grants.ts:4–69` | PERSONAL org `FOR UPDATE`, admin active user `FOR SHARE OF u`, previous ledger+audit by scoped key. Same terms return original grant. Changed terms conflict. One wallet increment, ledger and audit commit via SQL function. |
| `lock_mock_provider()`, `reserve_job_credits(uuid, uuid)`, `record_manual_credit_grant(uuid, uuid, bigint, text, text, uuid)`, `0003_phase3_admission_guards.sql:37–100` | Restricted SQL functions. Provider row `FOR SHARE`, eligible job `FOR UPDATE`, conditional update that returns success or failure and dependent writes. Grant update enforces total BIGINT limit and returns grant ID or null. Exact SQL in database appendix. |
| `requestDigest(keys, version, identity, request)`, `equalDigest(stored, calculated)`, `modules/jobs/replay.ts:26–59` | HMAC SHA-256 over fixed canonical tuple, constant-time digest comparison after format guard. No SQL in function. Recorded version selects historical key. |
| `checkedPrice(row: unknown)`, `estimateCredits(input, price)`, `modules/pricing/estimate.ts:37–99` | Strict policy validation and exact integer rates and limits. No SQL or paid call. |
| `signWav(key: string)`, `phase2/wav.ts:6–45` | SigV4 S3 GetObject URL, five minutes. No object fetch by API. Runtime signer credentials sourced only in server process. |

No implemented `createWithPersonalOrg`, generic repository factories or Worker query contracts beyond schema and approved predicates. An affected count of zero is an explicit guard or missing resource in the cited code. Worker claim/fencing, settlement, sweeps and balance reconciliation exist only as proposed SQL and workflows.

## HTTP integration contract

**Chain.** Gateway exposes public GET `/health` and protected ANY `/v1/{proxy+}`. For protected routes, trusted JWT context reaches the Lambda as `event.requestContext.authorizer.jwt.claims`. `handler` puts the event in AsyncLocalStorage, uses `@codegenie/serverless-express`, and makes claims available via `Phase2Dependencies.currentClaims`. Express disables `x-powered-by`, allocates a UUID in `res.locals.requestId`, sets `X-Request-Id`, installs finish logging (request ID and status), and parses JSON with 16 KB limit before mounting routes. The `/v1` guard checks Zod claims `iss, sub, token_use=access, client_id, scope`, configured issuer/client ID, scope membership, database readiness and active onboarded user. The org prefix parses the UUID and validates active personal membership. Write routes recheck OWNER under org lock. The admin prefix uses active platform admin plus active user, separate from org membership. Unknown Express route returns 404 `NOT_FOUND`; unknown protected path may hit auth and applicable prefix checks first. Gateway-level 401/403/404/CORS responses are outside Express. Local JWT verification uses the signed gateway and same event shape. No accepted development identity header.

**Errors and headers.** Authorization bearer and JSON content type at the protected transport for relevant requests. Only jobs and grants require `Idempotency-Key` (1–200 characters from `[A-Za-z0-9._:-]`). Safe error envelope is `{error:{code,message,request_id,...details}}`. Known `ApiError` preserves status, code and safe details. Zod and malformed JSON → 400 `INVALID_REQUEST`; oversized JSON → 413 same code; other unexpected errors → 500 `INTERNAL_ERROR`. `projects_active_name_uq` maps to 409 `PROJECT_NAME_TAKEN`. Missing account or resource in authorized context → 404 `NOT_FOUND`. Missing/invalid access claims → 401 `UNAUTHENTICATED`; denied scope, suspended user, inaccessible org/admin/owner role → 403 `FORBIDDEN`. Missing database → 503 `UNAVAILABLE`. Current contract/runtime difference includes parser 413 and runtime dependency errors on routes whose OpenAPI declares only common 400/401/403/404/409/500 responses. Exact operation-by-operation declarations are in the OpenAPI appendix.

In the table, `O=/v1/orgs/{orgId}`. Every `O` route uses membership. `Owner` means transactional recheck. Public root is local Express only. All handler references below refer to inline registrations in `backend/src/phase2/api.ts` unless noted.

| Method and path | Handler, inputs and authorization | Output, persistence and side effects |
|---|---|---|
| GET `/` | `createApp`, public direct Express | 200 `Hello World!`; no DB. Absent in Gateway/OpenAPI. |
| GET `/health` | `createApp`, public | 200 `{status:"ok"}`; no DB. |
| GET `/v1/me` | 288–291, authenticated | 200 `{id,org_id}`; first-access provisioning in middleware. |
| GET `/v1/orgs` | 292–299, authenticated | 200 `{items:[{id,name,role}]}`, active own PERSONAL memberships, ordered by ID. |
| GET `O/credits/balance` | 339–346 | 200 `{available,reserved}` decimal strings, 404 absent wallet. |
| GET `O/projects`, `O/assets`, `O/jobs` | 320–335, `list` | 200 `{items,next_cursor}`; UUID cursor, limit default 30 and 1–100, optional project UUID or `unfiled` filter applies to jobs/assets. |
| GET `O/projects/{projectId}`, `O/assets/{assetId}`, `O/jobs/{jobId}` | 320–335, tenant detail by UUID and visibility predicate | 200 relevant DTO, 404 invisible/absent, no external call. |
| GET `O/recycle-bin/projects`, `O/recycle-bin/assets` | 320–335, `list(...,true)` | 200 page of TRASHED/PURGE_PENDING, same cursor semantics. |
| POST `O/projects` | 370–383, owner, strict trimmed `name` length 1–200 | 201 project DTO, one insert, 409 active duplicate name. |
| PATCH `O/projects/{projectId}` | 384–399, same name schema, owner | 200 updated ACTIVE/ARCHIVED project, 404 absent/ineligible, name conflict 409. |
| DELETE `O/projects/{projectId}` | 400–405, owner, `projectAction(...,"trash")` | 204, durable trash and child provenance, 409 `PROJECT_HAS_ACTIVE_JOBS` or `INVALID_STATE`, no S3 call. |
| POST `O/projects/{projectId}/archive`, `/unarchive`, `/restore`, `/purge` | 406–418, owner, shared project action | 204 for archive/unarchive/restore, 202 for durable purge request. 404 absent/deleted, 409 invalid transition or active name collision. |
| GET `O/assets/{assetId}/url` | 419–439, scoped active audio/wav and active/archived parent or unfiled, key matches canonical attempt | 200 `{url,expires_at}`, `Cache-Control: private, no-store`. 404 ineligible, 503 signer not configured. Local signing with five-minute expiry, client fetches S3 directly. |
| PATCH `O/assets/{assetId}` | 440–455, owner, strict trimmed `title` 1–200 | 200 asset DTO, update and return visible audio, 404 otherwise. |
| DELETE `O/assets/{assetId}` | 509–513, owner, `assetAction(...,"trash")` | 204, durable trash, repeated TRASHED succeeds, no S3 deletion. |
| POST `O/assets/{assetId}/restore`, `/purge` | 514–519, owner | 204 restore, 202 durable purge, 404 absent/deleted, 409 invalid transition. Restore can clear project placement. |
| POST `O/estimates` | 347–354, owner, local mock admission config | 200 `{estimated_credits,max_credits,pricing_version}`. Strict `{project_id?,service:"tts",model,input:{text,voice_id,style?}}`. 404 missing project, 409 `PROJECT_NOT_ACTIVE`, 400 `VOICE_UNAVAILABLE`/`MODEL_INPUT_LIMIT`, 503 unavailable pricing/config. |
| POST `O/jobs` | 355–369, owner, estimate body + positive decimal-string `max_authorized_credits` and idempotency header | 202 `{job_id,status,settlement_status,reserved_credits}`. Same replay returns current state. 409 `IDEMPOTENCY_CONFLICT`, `ACTIVE_JOB_LIMIT`, `RECONCILING_JOB_LIMIT`, `ESTIMATE_CHANGED` (fresh estimate), `INSUFFICIENT_CREDITS` and invalid project. 503 for unavailable replay key/reservation/provider/pricing/config. No queue send yet. |
| PATCH `/v1/admin/accounts/{kind}/{id}` | 480–508, admin, `kind=users\|organizations`, UUID, strict `{active:boolean,reason:string}` | 204 state plus audit, 404 missing/unknown kind, 409 `INVALID_STATE` for changing own user. |
| POST `/v1/admin/orgs/{orgId}/credits/grants` | 464–479, admin, UUID, positive decimal `credits`, reason ≤500, idempotency header | 200 original/new `{grant_id,credits}`, 404 missing target, 409 conflict/inactive/limit, atomic wallet+ledger+audit. |
| GET `/v1/catalog`, GET `O/credits/ledger`, usage/admin pricing, model controls, general asset move | No executable route. §9 proposes catalog, ledger and admin families. Asset placement semantics are approved, endpoint and phase need reconciliation. | No final wire schemas for these routes. Earlier task-map forms remain historical evidence. |

DTO points for another implementation: `created_at` is a UTC timestamp with PostgreSQL microseconds in list projections. Project DTO includes `id,name,status,created_at,trashed_at,purge_after`. Asset DTO includes `id,job_id,project_id,title,media_type,bytes,duration_ms,status,created_at,trashed_at,purge_after`; duration/text bytes are decimal strings. Job DTO includes `id,project_id,service,status,reserved_credits,charged_credits,safe_error_code,created_at`; `charged_credits` and safe error can be null. Public job contract currently includes RECONCILING. Full definitions and nullable fields are in the OpenAPI appendix.

## Test environments and fixtures

| Environment | Real work and boundary |
|---|---|
| Local integration | Disposable PostgreSQL 17.7 with actual four-file history and a restricted runtime role. Use real Express and query layer via Supertest. Use random UUID-scoped subjects/orgs, separate owner/control and runtime connections, migration marker and synthetic clock inputs when seams exist. Seed cases through controlled DB fixtures or scripted local seeds. Use fixed relative database times or isolated rows around deadlines currently expressed via PostgreSQL clock. Use sessions, barriers, locks and Promise.all for concurrency. Use injected SQL faults or test-scoped rollback hooks against the real DB. |
| Local AWS emulation | Phase 1B four-container Compose project `filmassets1b`, loopback DB 55433, AWS emulator TLS 9297, gateway 5001, HAProxy exposure. Root Phase 0 DB uses 55432. Real Lambda bundles with synthetic signed local identity, local SDK clients, local CA and isolated credentials. Harness checks S3 conditional put, checksum, signed Range GET, deletion, SQS retries/redrive, SSM, SNS, Secrets Manager and FFmpeg WAV probe. Harness uses shortened queue timings for its test profile and explicitly simulates event source polling/deletion. |
| Dedicated deployed infrastructure integration | Endpoint/auth integration with actual Cognito claims and scopes, managed Lambda payloads/concurrency/visibility/DLQ and async delivery, Scheduler retry and invocation trust, KMS/SSM decryption and effective IAM, bucket CORS and SigV4, CloudWatch/SNS and Neon pooling/TLS. AWS verifications require explicit operator authorization and a dedicated environment. Emulator and synth do not prove managed service timing or access enforcement. |
| External provider contract | Controlled local HTTP stubs can exercise serialized bodies, headers, aborts, error mapping, and one send. Real Gemini verification needs a separately enabled approved account, synthetic inputs, an allowlisted model, spend bounds and result/billing checks. Exact model IDs, endpoints, rate limits, usage and error billing remain unverified. Voice Design and OpenRouter stay deferred. |

Local setup references `scripts/local up`, `migrate`, `seed-pricing`, `seed-scenarios`, `seed`, `poll`, `tick`, `test`, `test-arm64` and `down`. `down` leaves the volume and emulator state is ephemeral. `reset` is destructive to the designated volume. `backend/scripts/local-target.ts` requires the local marker. `local/compose.yml` binds dedicated DB, emulator and API services to a loopback proxy. The backend start script is the simple health server. The bundled signed gateway is required for the local transport boundary. The CI workflow starts PostgreSQL and runs separate Phase 0/2/3 and AWS harness commands. No Testcontainers configuration was found. Local test suites must use the approved loopback targets, no real `backend/.env`, no host AWS credential chain, and no paid provider. Live suites need separate explicit configuration and credentials. No setup was performed for this extraction.

Real existing suites include `tests/unit/foundation.test.ts` (Supertest → real Express health and error chain), `tests/integration/postgres.test.ts` (real pg → health-only database probe), Phase 2 (trusted claims injection, real Express, real runtime/owner PostgreSQL, signer stub, concurrent onboarding and lifecycle, migration-only guards), and Phase 3 (same real Express and PostgreSQL, fake identity claims/digest config, concurrent grants/admission, rollback, current price, HMAC rotation/erasure, tenant filtering and capacity). Phase 2/3 use synthetic SQL setup and close pools. Use separately disposable DB state for broader fixture cleanup. `tests/lambda.test.mjs` runs actual bundles with synthetic events. `scripts/local test` adds real JWT signing/verification and emulator use. In the 37-section suite, §27 SK-16 combines real proposed `createFinishJob` with the reconciliation unit. §30 WS-09/11/14 wires the proposed bootstrap into its Worker handler. §4 uses real Zod; §10 SJ-25 uses the real proposed hash helper. Their service dependencies remain fake and their imports are unresolved.

Reuse synthetic fixture IDs, fresh normalized inputs where they match the current DTO, logger capture, deterministic clock values and WAV bytes. The authored `makeFakeDb`, fake PG errors, fake `req`/`res` and direct handler runner cannot prove rollback, PG constraint errors, HTTP serialization, middleware order, gateway claims or tenant boundaries. For reconciliation, distinguish a DB fixture that deliberately creates a damaged state from runtime paths that would never permit it.

## Inspection summary

- Inspected repository instructions, root and local guides, plans and ADRs, phase task map, both Word sources and three architecture images, all 37 authored files/helpers, Drizzle/migration history and historical SQL/schema/seed, backend and infrastructure sources, relevant tests/scripts/Compose/CI, generated OpenAPI and client schema.
- Identified 16 current application tables and 28 OpenAPI operations, plus the direct Express root. The repository inventory records actual helper names and exact SQL. Separate appendices enumerate implemented and planned workflows, 28 integration boundaries, 40 coverage gaps, 37 unit assumption groups and seven cross-cutting discrepancy groups.
- Static checks verified that all 37 Word section IDs and all 460 case IDs appear in the authored code and that the packet reproduces all 37 unreachable and 37 assumptions blocks. Runtime evidence is historical. Current hosted CI, deployed cloud state, production configuration and live provider contracts were outside the inspection. Earlier handoff PDFs are referenced by the spec but were absent from the visible workspace. Private environment files and credentials were excluded.
