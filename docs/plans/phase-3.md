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
