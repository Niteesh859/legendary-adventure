# Phase 3 financial foundation and Worker

The first review gate is durable job admission under PROJECT_CONTEXT.md §3.1 and §7–10. The checkout already contains uncommitted Phase 2 migrations, local JWT wiring, tenant APIs, fixture seed and OpenAPI types. Preserve that work. The installed schema has immutable pricing versions, an append-only ledger and a partial unique active-job index. It lacks a reservation table and admission write permissions. Its historical fixture prices and request digests carry forward as historical evidence.

## 1. Pricing, credit grants and atomic admission

- Reuse the price ledger and add an optional versioned mock estimation policy. Select the latest effective version for the requested enabled TTS model. Require a compatible voice, bounded text and estimated output, and enabled mock provider controls. Use integer rates and exact rounding. Add no live price rows or quote subsystem.
- Add a same-org reservation record. Backfill only jobs with an existing reserve ledger event and a valid settlement history. Keep the installed migration history. Protect admission terms, the price snapshot and replay evidence from mutation while allowing later creative input erasure. Keep runtime wallet updates behind narrowly scoped database functions with transactional ledger and audit writes.
- Reuse signed identity and membership checks. Lock organization first, then check membership and active user, supplied project and job before the wallet and dependent rows. Project and job mutations share the organization lock. Grant idempotency is scoped to administrator and target organization. Job idempotency is scoped to organization and requester. Verify authorized replays before evaluating current project state, price, capacity or balance. Fail closed if a stored digest key is unavailable. Persist a local key across restarts, retain all versions covering live replay evidence, never reuse a version for different key material, and keep the canonicalization format stable across key rotation. A future format change must retain the old verifier. Production SSM key provisioning and retention approval remain pending.
- Add the three v1 routes and regenerate both OpenAPI outputs. Use the prepared local PostgreSQL 17.7 and the existing emulator. New admission creates durable ACCEPTED state and makes no queue or provider call.
- Accept when estimator and canonicalization unit tests pass, and real PostgreSQL proves authorized grants, grant/job replays, concurrent admission, distinct active and reconciling limits, same-org ACTIVE project checks, project trash races, stale authorization, immutable pricing, rollback and ledger/account agreement. Exercise the bundled signed gateway with mock prices through the local harness. Commands and results will be recorded below.
- §18 covers “Implement versioned pricing, deterministic integer estimator and max-authorized-credit checks (no stored quote)” and the admission portions of the grant, reservation and digest items. §19 covers duplicate requests, authorized grant replay, mid-transaction rollback and credit-only concurrency. Keep composite items open until their remaining cases pass.

## Later review gates

| Milestone | Acceptance |
|---|---|
| 2. Post-commit dispatch and repair | Use the existing main queue and scheduled Worker. Exercise failed initial send, send/record crash, early delivery, cooldown, overlap and lost messages using emulator and real PostgreSQL. Overdue jobs release their hold atomically through shared failure settlement. |
| 3. Fenced claims and provider expense | One winning claim and durable PREPARED attempt. Exercise stale tokens, unexpired leases, provider pause, budget races, fixed reconciliation deadlines, unknown costs and no second mock submission after SUBMITTING. Use real PostgreSQL and a deterministic mock provider. |
| 4. WAV settlement and DLQ recovery | Store and verify one WAV and manifest before publishing one asset. Exercise recovery after partial writes, excess release, overage cap, duplicate DLQ, rollback before acknowledgment and live-lease protection using emulator, mock provider and real PostgreSQL. |
| 5. Automatic purge and physical cleanup | Existing Worker expires 15-day trash in bounded batches. Exercise restore races, partial cleanup and retries, verified absence before creative erasure, preserved moved assets, financial/HMAC retention and orphan safety. |

Apply reviewed local migrations with the disposable-target guard. If runtime code needs rollback, restore the earlier bundle and retain the additive migration and recorded credits. Repair source/schema forward and never reset the existing volume to recover a failed run. Live AWS, Neon mutations, paid providers and browser conversion are outside this review gate.

## 2026-12-09 local review evidence

Milestone 1 is implemented. The installed schema uses the job UUID for the reservation identity and ledger association. The migration adds the reservation table and a nullable policy to existing immutable pricing versions. Its backfill recognizes consistent historical reserve and terminal entries. The historical seed now creates all 14 matching reservation rows. Rows without financial evidence remain historical. New admission requires a configured mock policy. The local fixture uses synthetic UTF-8 input units and an integer basis-point buffer.

The route tests exercised current-price authorization, exact bigint grants, concurrent replays, a project-trash race, one active job, the separate reconciliation cap, and rollback after dependent writes. HMAC verification passed on an erased input with the historical key. The unavailable historical key returned 503. The signed gateway exercised estimation and rejection of an ineligible submission. The CLI verified a fresh PostgreSQL 17.7 migration and scenario seed, and the existing marked database accepted the upgrade. Local checks and counts are in [SESSION_LOG.md](../../SESSION_LOG.md).

The [API developer guide](../api-developer-guide.md) documents the local curl review and expected PostgreSQL records. Review ends after durable admission. Milestone 2 starts with a bounded send of the committed job ID and recovery of stranded admissions. Queue dispatch, claims, expense, settlement, purge and their acceptance checklists remain open.

## Milestone 2 execution plan

The current checkout retains the API and Worker Lambda entry points, the existing Standard queue and the scheduled Worker event. The baseline must pass before dispatch changes. Add a retry-after timestamp on the job row and use a conditional database update as a cooldown for direct sends and overlapping sweeps. Record last_dispatch_at only after SQS confirms the send and only for the same cooldown claim. Send one bounded request outside all database transactions. A failed send or a crash before recording success leaves a repairable job. Only a newly admitted job starts direct dispatch. An early delivery identifies an already committed job independent of acknowledgment recording.

Maintenance scans bounded groups of accepted mock jobs with a Phase 3 snapshot. It skips ineligible sends when paused and closes expired accepted jobs even while sends are paused. Expiry under the organization and job locks releases the open hold, appends one RELEASE entry and closes the job together. Other states and any job with an attempt remain for fenced execution and recovery. Keep the cloud mappings and existing scheduler smoke gate as configured.

Verify both Lambda entry points, isolated PostgreSQL concurrency and rollback, and real Standard queue behavior against the local emulator. Prove initial delivery, repair after failure or unrecorded success, overlap suppression, pause, safe overdue refund and replay behavior. Verify local CDK assertions and synth. Keep the additive migration on rollback. Disable local sending while switching bundles. No Worker claims, provider calls, WAV settlement or purge in this milestone.

## Milestone 2 local review evidence

The admission baseline passed before edits. The API sends only after the admission transaction resolves. PostgreSQL gives each eligible send a cooldown ticket, and an older acknowledgment cannot replace a newer ticket. A claim is committed before contacting the emulator. The same Worker accepts a scheduled sweep for paused expiry and optional redispatch. Each expiry closes the job, returns its hold, and appends one release for overdue accepted jobs with no attempt. A short deadline race can leave a message referring to a closed job. The next milestone must make claims conditional on job eligibility.

Local sends are opt-in. The final run passed 7 unit tests, 10 Phase 3 tests, 2 Phase 2 tests, 1 baseline PostgreSQL test, 2 bundle tests, and 7 CDK assertions. The bundled API recorded an acknowledged emulator send. The bundled scheduler event released a fixture hold once across two invocations in a fresh network-isolated PostgreSQL 17.7 instance. See [SESSION_LOG.md](../../SESSION_LOG.md).

The next gate is fenced claims and provider expense. Keep the local generation and DLQ handlers in wiring mode pending that gate. Hosted deployments, live scheduling and cloud role provisioning remain open.

## Milestone 3 execution plan

Start from the reverified admission and dispatch baseline. Reuse the existing attempt, budget and provider-control tables. A generation delivery is only a trigger. Under the organization and project locks, claim an eligible accepted job and create its PREPARED attempt with a fresh execution token and lease. Lock the job and attempt before the provider and budget rows. Check ownership, the lease, active account and project, provider pause and spending room immediately before authorizing one submission. Include prior-month open exposure in the cap and settle provider expense against the attempt's original UTC month. Call the deterministic mock only after the SUBMITTING transaction commits.

Maintenance fences expired PREPARED attempts and can requeue before the original dispatch deadline. A submitted attempt that loses its owner becomes unknown with a fixed deadline derived from lease expiry. Confirmed mock expense and unknown exposure are independent of customer credits. Until WAV checkpointing is implemented, successful mock usage enters reconciliation pending output. Expired reconciliation releases the customer hold and retains the evidence. Proven rejection releases both holds immediately. Credential failure and cost overage pause mock submission persistently and record audit evidence. Keep generation consumption opt-in in the local stack.

Verify duplicate and early deliveries, old execution tokens, budget races, prior-month exposure, pause, lease expiry before and after submission, fixed deadlines, one refund, and known and unknown spend. Exercise the existing Worker entry point and Standard queue. Review ends before WAV persistence, DLQ settlement and automatic purge. Retain the additive SQL on code rollback and disable local mock consumption while switching bundles.

## Milestone 3 local review evidence

The checkout passed the dispatch baseline before edits. Migration 0006 uses guarded PostgreSQL functions and the existing Phase 2 tables. PostgreSQL grants one current attempt and lease, then authorizes a single submission against its original UTC budget month. An expired PREPARED attempt can be safely replaced. Expired SUBMITTING or failed outcome persistence leaves conservative exposure. Fixed reconciliation deadlines use lease expiry for lost owners and observation time for direct results. Customer refunds leave confirmed expense or unknown exposure intact. Synthetic confirmed results wait in RECONCILING until the verified output milestone.

The final run passed 8 unit checks, 16 Phase 3 integration tests, 3 previous PostgreSQL tests, 2 Lambda bundle checks and 7 CDK assertions. A separate bundled Worker probe exercised strict message parsing, duplicate delivery, and one deadline refund in a fresh network-isolated PostgreSQL 17.7 database. The existing scenario seed worked alongside the seeded local budget. See [SESSION_LOG.md](../../SESSION_LOG.md).

The next review gate is verified WAV settlement and DLQ resolution. Later provider cost evidence needs an authorized reconciliation path. Local provider execution remains opt-in and cloud deployment evidence remains open.

## Milestone 3 independent review and approval

A separate-context, medium-reasoning reviewer inspected the approved scope, ADRs, SQL migrations, privileges, Worker and API code, generated contract, and test assertions against `627d0d7`. The review and both re-reviews were read-only.

| Finding | Disposition |
|---|---|
| MEDIUM, blocking verification gap. The previous test acknowledged an emulator delivery before directly calling the execution service as database owner. | The checked-in test now processes a real emulator delivery through the bundled Worker with the `film_runtime` role. It proves acknowledgment after a durable result, redelivery after an injected database error, and only one attempt. The test also passes on its own. |
| MEDIUM, blocking confirmed defect. An in-flight credential failure or overage could lose its audit and notification after another attempt had already paused the provider. | Migration 0007 records an incident for each fenced attempt and preserves the original pause timestamp and reason. Tests verify both audit rows and replay deduplication. |
| MEDIUM, nonblocking robustness gap. Confirmed expense could be recorded without bounded usage evidence. | The mock adapter and the database validate outcome evidence before confirming expense. Tests cover malformed usage, unchanged exposure and a direct ambiguous mock failure. |
| LOW, nonblocking confirmed race. PREPARED recovery could check the deadline before waiting for the provider lock. | Recovery now rechecks after acquiring the lock. The regression test confirms blocking in PostgreSQL and waits past the stored deadline before releasing the lock. |
| LOW, nonblocking test coupling found on re-review. The monthly budget was seeded by the first Worker test. | Seeded the budget in shared setup. Added pre-submission coverage for archived projects and revoked memberships, including zero mock calls and full refunds. |

The final independent re-review found no remaining blockers. The main-agent rerun passed 21 Phase 3 tests and the focused bundled queue test. The phase-wide run also passed 8 unit tests, 3 earlier PostgreSQL tests, 2 bundle smoke tests, and the local emulator harness. See [SESSION_LOG.md](../../SESSION_LOG.md) for command evidence.

A paused ACCEPTED job with no deliverable message still resolves at its normal expiry. Live AWS, managed scheduling, late provider cost reconciliation, and WAV and DLQ execution remain open. The operator approved continuing to milestone 4 and moved the standing independent review gate to the end of each phase. This milestone review remains historical evidence.

## Milestone 4 execution plan

Recheck the prior local suite. Use the existing Worker and private S3 bucket. After a confirmed mock result, acquire an output lease with a fresh token, write the canonical original WAV and manifest conditionally, and read both back before publication. Validate exact byte count, PCM format, duration, SHA-256, and immutable job/attempt/pricing/usage evidence within bounded reads. Scheduled recovery verifies existing objects under a new lease and within the original reconciliation deadline. A missing or invalid checkpoint cannot publish or cause another submission.

Finalize under the organization, project, job and attempt fences. Atomically publish one asset, settle the open reservation and append one ledger entry. Use snapshot rates and observed synthetic usage, cap charges at the hold, and leave confirmed provider expense independent. Keep the manifest and WAV for later deletion handling.

Use the existing Worker DLQ route. Acknowledge only after durable disposition. Record malformed, missing, historical, stale and active-lease deliveries separately. Close eligible jobs and refund once, preserving confirmed or unknown expense. Exercise rollback, late and duplicate deliveries, immutable checkpoint recovery, and one-asset settlement on local PostgreSQL and the AWS Emulator. Stop this milestone before automatic purge and the full Phase 3 independent review.

## Milestone 4 local verification

The pre-change suite passed all 21 Phase 3 tests. The bundled local Worker now verifies private WAV bytes and a matching manifest before a fenced settlement publishes an asset. The manifest records job, tenant, attempt, pricing, synthetic usage, expense, credit hold and PCM evidence. An overlapping sweep recovered one complete checkpoint after injected rollback. A stale token, corrupt WAV and missing manifest could not publish. The DLQ tests verified an active lease, a failed database invocation that retained the emulator message, redelivery, a duplicate after refund and a durable malformed-message disposition.

The final run passed 9 unit tests, 26 Phase 3 integration tests, 3 earlier PostgreSQL tests, 2 bundle tests, the emulator harness and 7 CDK assertions. Build, static checks, migration validation, contract drift and credential-free synth passed. Automatic expiration, physical purge and orphan cleanup remain in milestone 5. The independent review is due at the end of Phase 3.

## Milestone 5 execution plan

Use persisted recycle-bin deadlines and the existing scheduled Worker. Transition eligible projects and assets to irreversible purge under the organization lock. Keep independently trashed assets restorable and leave moved assets and their required creative inputs available. Limit project transitions, child transitions, job cleanup, and storage work per tick. Lock and recheck terminal jobs before and after physical deletion. Use only approved object names under the immutable tenant/job prefix. Verify the local bucket is unversioned and the attempt prefix is empty before erasing metadata or input. If deletion, version verification, or listing fails, leave the durable work pending. Revisit terminal orphan prefixes after a grace period to catch late writes. Retain financial, provider-cost, and versioned replay evidence.

Verify restoration racing expiry, partial object deletion with retry, moved and independently trashed assets, a retained result, expired orphans and late arrivals, and replay after input erasure. Add a read-only ledger, reservation, and budget consistency probe to the scheduled branch. Run the complete phase checks and request a separate-context, read-only independent review before seeking approval for a new phase.

## Phase 3 independent review and operator gate

The complete local phase was reviewed by a separate-context, read-only subagent at medium reasoning. It inspected requirements, ADRs, SQL, Worker and API source, and actual assertions across admission, dispatch, execution, settlement, DLQ and purge. It found no CRITICAL or HIGH findings.

| Finding | Resolution and evidence |
|---|---|
| MEDIUM blocker. Storage monitoring counted purge candidates and missed retained objects and mismatches. | Migrations 0011–0012 and the inventory Worker add a persistent revision-checked cursor. Tests compare complete bucket bytes across pages, observe extra objects, and detect missing retained output. |
| MEDIUM blocker. Recurring orphan work could starve irreversible purge, and the batch could exceed the Worker limit. | Irreversible work has its own lane. The inventory detects terminal orphan prefixes with a one-hour grace period. A rejected candidate yields to later eligible entries on the same page. The scheduler has a shared 115-second start-work budget. Tests cover delayed storage and rejected plus eligible candidates on one page. |
| MEDIUM blocker. A WAV publication failure could suppress the provider-pause incident signal. | The incident callback runs after the persisted outcome and before publication. An overage followed by an injected output failure still emits once. |
| MEDIUM configuration gap. A pricing policy could admit output beyond the 120-second mock WAV limit. | Estimation clamps the available duration while preserving existing pricing versions for supported input. Unit assertions cover both sides. |
| LOW acceptance gap. A signed GET had only been checked on a historical fixture. | The generated asset is downloaded through its API-signed URL. The integration test verifies HTTP 206 and all 5,164 original bytes. |

Final independent re-review found no remaining local blocker. An inventory report measures a rolling scan, and unsupported objects are reported for investigation. The tested cleanup target is unversioned local S3. Live AWS, alerts, late provider-cost reconciliation and paid provider behavior need separate acceptance. Phase 4 is pending explicit operator approval.
