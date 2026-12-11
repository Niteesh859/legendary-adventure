# Duration-based dialogue generation and provider exposure

The operator approved the architecture and milestones with clarifications recorded in the [billing protocol](../BILLING_PROTOCOL.md). The local implementation uses baseline `4ae577c`, the verified spoken-text tokenizer, and the approved full model input allowance and bounded payloads. No live changes or paid provider validation were performed.

## Approved behavior

- Count normalized spoken text with one versioned rule. For dialogue, sum the counts of individual ordered turns by stable speaker ID and across the job. Enforce both 218 text tokens and 120,000 estimated milliseconds per speaker and 981 text tokens and 540,000 estimated milliseconds per job, using 550 ms per token. Repeated turns from one speaker all count toward that speaker. Style, speaker IDs and payload overhead do not contribute to the customer's estimated duration.
- In the customer wallet, reserve once at 500 credits per minute, rounding up once for the full job. There is no customer buffer, fixed fee or input charge. At 218 tokens the estimate is 119,900 ms and the hold is 1,000 credits. At 981 tokens the estimate is 539,550 ms and the hold is 4,497 credits. On success settle against measured final WAV duration up to the original hold. On terminal failure release the hold exactly once. Preserve audited grants and append-only ledger semantics.
- Build an ordered, immutable call plan from contiguous turns. Include styles and all billable overhead anew for each call. Reserve the sum of the calls' modeled exposure before first submission. Preserve provider spend or unresolved exposure independently of a customer refund. Publish only one verified private WAV and manifest for a completed job.
- Keep provider tokens, rates, USD amounts, intermediate audio and operational failure reasons out of public API responses and logs. Admission can return a safe validation error such as `MODEL_INPUT_LIMIT`. Worker failures surface the safe generation code.

## Evidence and conflicts to resolve

| Area | Evidence and decision |
| --- | --- |
| Provider speech limits | Google documents 8,192 input tokens, 16,384 output tokens and up to two prebuilt speakers in one native Gemini 3.8 Flash TTS interaction. It demonstrates ordered text items with speaker annotations. Current application supports only Kore. Use validated voice identifiers and verify attribution and turn order on the exact endpoint. Use the single-speaker request shape for single-speaker batches. Do not introduce Voice Design. |
| Output exposure | The Interactions reference defines `generation_config.max_output_tokens` as a response limit. The shipped `v1beta` TTS unary WAV route already sends it, but short successful samples did not reach it. The model-level limit, configured request limit and billable usage are distinct. Confirm native WAV behavior, partial/incomplete response, measured usage and absence or treatment of separately billable token categories at the cap. Keep full conservative exposure for any provider mode whose lower limit is unverified. |
| Rate-card and duration assumptions | Google publishes 25 audio tokens per second and December Standard input/output rates of USD 0.50/9 per million, changing to USD 1/18 on 2027-01-01. Use the approved 26 as a 4% planning margin, version it, and meter reported usage at the applicable rates. 550 ms per text token is a customer estimation rule. It cannot enforce output length. The protocol's 13,926 cap is an upper bound on a planned call. A shorter call sends its own lower cap. |
| Price activation | The Sydney dev v1 policy in the handoff used 60 credits/min, 20 ms per byte, an input fee, a 25% customer buffer, and 250 output tokens. The approved 500 credits/min, 550 ms per spoken token, zero fees and zero customer buffer need a new immutable pricing ledger version and reviewed activation tooling. Preserve historic balances, quotes and snapshots. Update `backend/scripts/local-gemini-pricing.ts` and the dev/production operator runbooks for the new version. |
| Input counting | Select Gemini model-specific `countTokens` as the first v2 customer counter. Count each normalized spoken turn, then sum by speaker and job. Use the same pinned model and counter policy at quote/admission. Verify support for the exact model, a separately scoped counter credential, billing treatment and latency before live use. The counting API accepts a different request shape from TTS Interactions. Do not assume a text count measures serialized speech annotations. Use 8,192 as the modeled billable input bound. Bounded payload sizes replace the 6,963-token admission guard. |
| Estimate versus actual WAV | 120 s per speaker and 540 s per job are estimated admission limits. The final WAV has a separate hard cap of 540 measured seconds. Validate each provider response against its own request, bounded bytes/time and the remaining final PCM allowance. A two-speaker provider WAV may exceed 120 s. No per-speaker measurement. An unusable partial response fails the full customer job and refunds it while retaining all incurred provider expense. |
| Call planning | Greedily pack contiguous turns with at most two prebuilt voices. Set the request limit to `ceil(call_estimated_ms × 26 / 1000)` and keep the protocol's 13,926 outer guard. A 218-token single-speaker call needs 3,118 output tokens and a full two-speaker batch needs 6,235, so the current 3,000 schema cap must be raised for v2. Split only during planning at turn boundaries or reject before holding credits. No paid fallback and no truncation of the plan. |
| Output size | 120 s at 24 kHz mono PCM16 is 5,760,000 PCM bytes. At 540 s the final PCM alone is 25,920,000 bytes. The current 120 s limit is present in the adapter, native WAV validation, final manifest validation and SQL settlement. The frontend MP3 reader is limited to 16 MiB, roughly 5 min 49 s for this PCM format. WAV playback/download and MP3 need separate long-asset memory and browser acceptance. |
| Budget interpretation | Reserve the greater of twice the forecast and the modeled maximum billable cost for each call. A static 13,926-token outbound limit allows a January modeled cost of 257,631 micro-USD with a 6,963-token input bound, while the protocol's 100-text-token example forecasts and doubles to 51,720 micro-USD. The smaller reservation is valid only if the corresponding request's modeled maximum also fits. Long jobs can naturally exceed the historical 151,552 micro-USD dev smoke authorization. No fixed dollar cutoff is proposed as a product duration limit. |

Official references for the table. [Speech generation](https://aistudio.google.com/docs/speech-generation#multi-speaker) · [Model limits](https://aistudio.google.com/docs/models/gemini-3.8-flash-tts) · [Interactions reference](https://aistudio.google.com/api-reference/interactions-api.md) · [Token counting](https://aistudio.google.com/docs/tokens) · [Standard rates](https://aistudio.google.com/docs/pricing#gemini-3.8-flash-tts)

## Implementation milestones

### 1A. Contract, deterministic quote and provider plan

- Add backward-compatible single-speaker and ordered dialogue contract variants in [contracts.ts](../../backend/src/modules/jobs/contracts.ts). Dialogue holds explicit prebuilt voices, stable speaker IDs and an ordered turn list, plus bounded style fields. Normalize consistently. Keep existing single-speaker input accepted as before. Version the canonical HMAC in [replay.ts](../../backend/src/modules/jobs/replay.ts) for dialogue, and keep v1 replay and tombstones working. Include turn order, speaker assignments, styles and credit authorization in the digest. Provider plan and counted tokens are derived server-side.
- In [estimate.ts](../../backend/src/modules/pricing/estimate.ts) add a versioned pricing policy for the approved customer formula and an internal call planner. Greedily pack contiguous turns up to the verified provider speaker, payload and per-call output limits. If a turn cannot fit an empty validated call, return a safe validation error. No implicit paid fallback. Use one integer calculation for quotes and admission. The plan freezes each call's indices, prebuilt voices, estimated input/output usage, modeled input and output bounds, requested token cap, forecast and reservation. Store creative data only in the erasable normalized and original inputs. Use turn indices in the financial snapshot so physical purge can clear creative content while preserving cost/replay evidence. Preserve ordered raw original input separately.
- Compute forecast with the active versioned rate card using spoken duration to estimate output tokens and full request planning input. Compute modeled maximum from the reliable billable input bound and actual request token cap, with any supported extra billable categories or margin. In integer micro-USD use `callExposure = max(2 × forecast, modeledMaximum)` and `jobExposure = sum(callExposure)`. Round each provider call consistently with actual metering. Use a conservative input estimate/bound until exact payload overhead can be counted. Example at January rates with a 1,430-token output cap and 8,192 input bound, the modeled maximum is 33,932 micro-USD. A 120-token verified estimated input would produce a 51,720 micro-USD buffered forecast and therefore a 51,720 micro-USD hold. If the forecasting input must also use 8,192, the hold is 67,864 micro-USD. This example is arithmetic, not an approved output-cap selection.
### 1B. Tokenizer cache, rate limits and API integration

- In [admission.ts](../../backend/src/modules/jobs/admission.ts) and [phase2/api.ts](../../backend/src/phase2/api.ts) use the same prepared plan in estimate and admission. Precheck auth, ownership and existing replay before counting. Run the selected counter outside any SQL transaction with its own total deadline and bounded concurrency, then recheck the same conditions under the org lock. A counter timeout or unsupported result fails closed with a safe error before charging. Inside the existing org-locked admission recheck tenant/project, price identity and validity, provider, idempotency and limits. A price-version race returns a fresh estimate/conflict without taking a stale hold. Keep customer-visible responses in credits. Extend [OpenAPI](../openapi.yaml), its generator/schema references and [frontend adapter](../../frontend/lib/backend.ts) plus generated types. Keep multi-speaker UI off until verified contracts and the voice catalog are ready. Do not let the deployed v1 Worker receive a reserved v2 job. The v2 quote and admission paths can be exercised locally with injected dependencies, with admission disabled until the v2 execution path is installed.
- Acceptance includes 218/219 per speaker, 981/982 per job across at least five speakers, repeated speakers, style-only changes, multilingual text and normalization, token-count failures, rate expiry and stale quotes. Test provider sums, rounding, capped output, reordered-turn conflicts, replay after purge, and absence of provider amounts and creative logs. Verify no metering-service call runs under a DB lock or on a resolved replay.

### 2A. Durable execution and accounting transitions

- Add compatible Drizzle migration(s) after `0015`, update [schema.ts](../../backend/src/database/schema.ts), Drizzle metadata/journal and runtime grants. Keep v1 RPCs and records deployable during rollout. Add one durable child row for each planned call keyed by attempt and ordered index, with unique same-job linkage, transition constraints, billed month/amount, usage, outstanding share and verified checkpoint evidence. Reuse the existing job and parent attempt for execution ownership, final artifact and aggregate budget evidence. Update runtime grants in `backend/scripts/runtime-grants.sql` and its local counterpart. Restrict execution functions to the runtime role, with fixed search paths. The parent attempt is the reporting source for aggregate reservation and cost. Child values explain it and must not be counted a second time. V2 can have known spend and open exposure at once. The current invariant query filters by a mutually exclusive status, so explicitly count both v2 amounts and compare each to the child sums.
- Reuse `reserve_job_credits`, the terminal wallet release and settlement operations, the current UTC budget row and provider pause mechanism. Factor shared attempt/budget and wallet transitions out of the relevant functions in [0006](../../backend/drizzle/0006_worker_execution.sql), [0013](../../backend/drizzle/0013_gemini_tts.sql) and [0014](../../backend/drizzle/0014_gemini_outcome_guards.sql) through reviewed new migrations. Acquire org → project → job → parent attempt → call → provider → shared budget lock/row → wallet in consistent order. Reserve the whole job exposure atomically before the first call while writing its durable `SUBMITTING` marker. Each subsequent call requires a fresh permission/rate check and successful prior checkpoint. Set `SUBMITTING` and commit before each paid request. After a known outcome, move that call's share to committed actual or release proven non-billable exposure. Keep unstarted shares reserved until completion or cancellation. On failure release never-submitted shares. On a timeout, crash or ambiguous result, retain the uncertain share through the refund deadline and preserve confirmed prior costs. Reconcile late confirmed cost with an audited, idempotent provider-only path. If usage exceeds request bounds or exposure, record valid billable evidence, pause and alert, stop the remaining calls and apply the customer failure policy. Never infer zero cost from missing usage, an unusable WAV, or a 429 whose billing is unconfirmed.
- Preserve the budget month on each billed/ambiguous call. Approved rollover behavior is to stop new submissions for that job when the reserved UTC month or rate card expires, release only unstarted shares and follow ordinary failure/reconciliation rules. This avoids repricing a job or charging new work to a closed month. Keeping the job across rollover would require a reviewed atomic transfer of the unused hold into the new month.
### 2B. Queue continuation, late cost and Worker recovery

- Extend [mock-execution.ts](../../backend/src/modules/jobs/mock-execution.ts), [dispatch.ts](../../backend/src/modules/jobs/dispatch.ts) and [worker.handler.ts](../../backend/src/handlers/worker.handler.ts) with version-aware claim, next-call, checkpoint and recovery paths. Use the same job-ID SQS wake-up payload. Use bounded sequential provider execution, ideally one call per invocation followed by a post-commit wake-up for the next unsubmitted call. Rotate and verify execution fences at each claim. A duplicate or stale delivery cannot re-enter `SUBMITTING`; Scheduler repairs only missing continuation or finalization wakes. A crashed submission is never sent again, even after the lease expires. Preserve the original 30-minute first-dispatch deadline and the fixed ambiguity deadline. Persist a separate continuation deadline from the first durable submission, independent of lease renewal, retries and reconciliation. Review DLQ handling and the existing one-active-job constraint for processing jobs awaiting a continuation.
- Update budget invariant readback, recovery, DLQ and incident reporting for aggregate evidence and uncertain calls. Locate authoritative SQL and entry points in the latest Drizzle chain before writing replacement functions. Test concurrent whole-job reservations, prior-month unknowns, rollover, duplicate deliveries before and after each transition, STS/SSM pause between calls, stale tokens, lease/deadline races, lost continuation wake-up, missing usage, and overage. Verify one wallet reserve and one terminal entry. Test a failure on the middle call and a late cost record after refund.

### 3. Gemini adapter and verified WAV assembly

- In [tts.ts](../../backend/src/integrations/gemini/tts.ts) serialize one planned call with ordered native speech annotations and per-call output limit. Read back and meter all supported billable usage categories under the frozen rate card. Recognize a capped, incomplete or unusable result. Verify whether the endpoint exposes a usable terminal reason for cap-reached audio, including a nominally completed file cut mid-turn. Preserve valid usage even when audio is rejected. Lock provider submission once and keep HTTP and SDK retries disabled. Measure actual provider duration from PCM frame counts, not from the estimate.
- In [mock-output.ts](../../backend/src/modules/jobs/mock-output.ts), [native-wav.ts](../../backend/src/modules/audio/native-wav.ts) and the settlement functions add distinct per-call and final validation limits. Stage immutable numbered private checkpoints under the existing attempt prefix, recording identity, frame counts, hashes and format. Mark a call ready for continuation only after verifying its checkpoint. Recover from local checkpoints under a fresh fence. If submitted audio cannot be recovered, fail/refund without sending that call again. Join validated PCM segments in order using one RIFF header, measure final duration once from total frames, and publish one original WAV plus manifest. Never expose a partial asset. Use bounded streaming or disk-backed assembly if required by memory measurements. Keep the existing signed final object path.
- Update [verified-purge.ts](../../backend/src/modules/jobs/verified-purge.ts), [storage-inventory.ts](../../backend/src/modules/jobs/storage-inventory.ts) and SQL storage cleanup/readback for checkpoint keys, bounded manifest v2 size and recoverable attempts. Finalization and deletion retain spend evidence, erase creative input only after physical verification, and keep old v1 objects readable. If exposed to long audio, update the verified limit in [mp3.ts](../../frontend/lib/mp3.ts) after browser resource tests, or document the MP3 size restriction while WAV remains available.
- Test ordered multi-call assembly, variable-length RIFF extras, bad format, missing/changed checkpoint, crash before and after upload/manifest/settlement, aggregate samples and hash, a valid two-speaker provider WAV over 120 s and exact 540 s final acceptance plus one-frame-over rejection, provider over-cap/truncated usage, private S3 and auth scope, browser support, and auto-purge of all checkpoint objects without erasing financial records.

### 4. Local release, operator canary and promotion

- Run the existing checks with mocks and the [isolated local environment](../../LOCAL_DEVELOPMENT.md). Use `pnpm --dir backend test`, `test:phase2`, `test:phase3`, `test:integration`, `test:lambda`, lint, typecheck and build. Regenerate backend OpenAPI and frontend schema, check drift, then run frontend checks and a mock browser flow. Rehearse migrations and grants on an empty database and a v1-populated isolated clone, with an older bundle and in-flight v1 jobs. Use `pnpm --dir infra test` and `pnpm --dir infra synth` offline. Run independent read-only review and re-review after each implemented milestone using the R7 evidence and finding format. Resolve correctness, accounting, concurrency and edge-case findings before advancing, then run the final phase review.
- Existing Sydney architecture stays one API Lambda and one Worker with existing SQS/DLQ, 900 s queue visibility, private S3 and 15-minute Scheduler. Current constraints are a 20 s API Lambda, 150 s Worker, 180 s execution lease, 20 s Gemini request deadline, 512 MB Sydney dev Worker and two concurrent main-queue invocations. Measure largest supported provider response, final WAV assembly, verification and recovery before raising size or timeout. Use bounded continuation to avoid extending Lambda lifetime for a whole dialogue. If provider timeout must increase, prove remaining time and lease fencing, align SQS visibility with Lambda timeout and preserve maintenance headroom. Keep resource changes conditional on measurements and account quotas. If a remote token counter is necessary, separately review API credentials, permitted methods, latency and throttling. The API must not receive the Worker generation credential.
- Review [runtime-settings.ts](../../backend/src/integrations/aws/runtime-settings.ts), [API handler](../../backend/src/handlers/api.handler.ts) and [infra platform stack](../../infra/src/platform-stack.ts) for a version-scoped rollout, rechecked kill switch and isolated secrets. The dev preview selector should authorize an exact job and total planned exposure. Its previous one-call smoke approvals do not authorize dialogue. Preserve API IAM for only the final WAV. Confirm that the Worker has only the needed permissions under the attempt prefix for checkpoints. Keep recovery and cleanup active independently of the spend switch. Add dimension-bounded metrics for limit breach, stopped continuations, cost overage and unresolved exposure. Compare modeled call throughput to project RPM/TPM/RPD before deciding whether existing concurrency is sufficient.
- After separate approval, the operator uses Sydney dev in account `371861911846`, `ap-southeast-2`, on the isolated branch named in the [Sydney handoff](../phase-4-dev-handoff.md). Reconfirm branch, quota, rate, month budget, selector-off and global-flag-off states. Dry-run quote and submit with a mocked provider first. Approve an exact cap-reaching native TTS canary job, billed-token observation and maximum exposure using the currently defensible conservative bound. Verify exact endpoint behavior for one and two voices, a limit-reaching response, input-limit rejection and billed input within the 8,192-token allowance for style-heavy requests, usage for incomplete output, and a bounded multi-call job only after those checks pass. Match billing when available. Until output cap behavior is demonstrated, reduced exposure must stay disabled. Next authorized operator handoff should include exact synth/diff/apply commands for the chosen bundle, migration revision, approved job/call count, and rollback.
- Production paid activation remains separate from baseline and from dev canaries. Use a reviewed stage-specific gate and budget. Roll back by closing new admissions/paid submissions first, retaining healthy readback, reconciliation and cleanup for started jobs, and restoring the compatible previous bundle when v2 processing is safely drained or isolated. Preserve the database migration history, jobs, credits and storage.

## Tokenizer feasibility and approved operational defaults

1. Confirm the documented `models.countTokens` method works for `gemini-3.8-flash-tts` against a separately approved synthetic, non-inference fixture. Obtain repeated per-turn counts for ASCII, multilingual text, punctuation and normalization. Confirm the service's charge treatment, quota, and credential isolation before use. Keep the Worker-only generation key out of the API role. Use a counter-specific credential with method restrictions where supported. If the API key mechanism cannot constrain inference, isolate the counter project and apply a fail-closed security and spend policy before shipping. Validate that quotes can meet API latency at maximum turn count. Propose at most four simultaneous counting requests and a 12-second total count deadline inside the existing 20-second API Lambda window. Do not store plaintext solely to cache counts. Mock counting in local tests.
2. Treat the full request input cap and actual expense as different checks. Probe model-compatible payload accounting with styles and multi-speaker metadata separately. Use the full 8,192-token input allowance for both forecast and modeled maximum, with bounded request sizes rather than an exact full-payload token limit. Handle provider input-limit rejection through the existing failure and refund rule. Enable reduced output exposure only after a separately approved cap-reaching paid canary demonstrates actual Gemini usage and truncated-output behavior.
3. The operator approved **24 normalized dialogue turns**, **12 paid call slots**, and a **60-minute continuation window from the first durable submission**. Snapshot these planning limits with the job. The existing 30-minute initial dispatch deadline and 15-minute ambiguity window are separate. A 12-call job can use at most 30 minutes of 150-second invocation slots, with room for a 15-minute repair sweep, lease expiry (180 seconds) and finalization. This is an operational deadline, not an SLA or quota guarantee. Reject plans exceeding the configured turn/call counts before the wallet hold. Test a full 981-token job within these defaults and unplannable speaker-switch patterns. Confirm project RPM, TPM and RPD and load-test against the 512 MB dev Worker before live activation. If a measured long-call timeout must exceed the current 20 seconds, tune it within the 150-second Worker budget first. The current 900-second visibility is six times the Worker timeout, so any higher Worker timeout needs a coordinated queue and lease review. [AWS SQS event source mapping](https://docs.aws.amazon.com/lambda/latest/dg/services-sqs-configure.html) · [API Gateway HTTP API quotas](https://docs.aws.amazon.com/apigateway/latest/developerguide/http-api-quotas.html)
4. Use bounded disk-backed or streamed PCM assembly as the initial design and test large snapshots using synthetic WAVs. Set per-call body bounds from verified format, remaining frame allowance and provider limits, with time and storage budgets. Preserve local finalization after rate-card expiry or month rollover when all required segments were already checkpointed. If a required call remains unsubmitted at that point, stop the job and release the customer hold and unused provider shares.

The non-inference tokenizer probe, provider-side cap proof, call and assembly latency, quotas, memory measurements and pricing rollout are release dependencies. This document records the chosen tokenizer path and proposed defaults. It does not mark those external dependencies verified.

## Non-inference tokenizer verification

The operator authorized synthetic non-inference testing of the exact Gemini 3.8 Flash TTS model. The probe used only the fixed model metadata and `models/{model}:countTokens` paths on the Gemini Developer API, with the configured local credential in the request header and no credentials or prompt text in output. No inference endpoint, AWS tooling or live configuration was used.

| Check | Result |
| --- | --- |
| Exact model support | Metadata returned HTTP 200, advertised `countTokens` and reported 8,192 input and 16,384 output tokens. |
| Spoken text | HTTP 200 with 6 tokens for an English sample and 6 on repeat. A punctuation variant returned 7, Hindi 10, Telugu 11, Japanese 8. A French fixture returned 7 in NFC and 8 in NFD. This supports consistent application normalization and rejects character ratios as substitutes. |
| Dialogue and style | Two plain text parts returned 12 tokens. Flattened labels and style returned 16 and 24 respectively in their separate fixtures. The native Interactions request with ordered `speech_metadata` returned HTTP 400 for unknown fields, with and without style. Wrapping the native request as GenerateContent also failed. Valid GenerateContent `speechMetadata` parts, and the full translated wrapper with two voice configurations, all returned the same 12 tokens with or without style. Translation does not establish full Interactions input parity or an upper bound on its billed overhead. Use the textual count for duration only. |
| Latency, quota and price | Across both probes, 17 successful token counts returned in 144–332 ms from this workstation. No request returned 429. This is single-request evidence and establishes neither a maximum quota nor AWS latency. Google says token counting is unbilled and excluded from inference quotas. Verify any separate service quota and credential restrictions before production. |
| Credential | The configured local Gemini credential authenticated the probe. A narrowly scoped production counter credential and enforcement that it cannot invoke inference remain unverified. Keep it separate from the existing Worker key. |

[Gemini countTokens schema](https://aistudio.google.com/api-reference/tokens/count-tokens) · [Google billing FAQ](https://aistudio.google.com/docs/billing#is-gettokens-billed)

### Cache and admission design

Cache only successfully validated per-turn counts. Use a short TTL, proposed at 10 minutes, keyed by an organization-scoped versioned HMAC of exactly the normalized spoken turn, model identity/revision and counter policy. Store the count and expiry, with no plaintext. A bounded PostgreSQL cache lets a later admission request reuse counts across Lambda instances. Expire rows through bounded maintenance, and budget quota by uncached turns rather than HTTP request count. Use in-flight deduplication for identical misses within a request, and deduplicate repeated turns in the same dialogue. A new model or tokenizer version is a cache miss. A style or speaker change can reuse the same text count, but admission must rebuild the plan with the submitted style, speakers and active pricing.

Use mandatory auth and byte, turn and other cheap validation first. Apply existing API Gateway throttles plus a configurable cross-instance per-org allowance for cache misses, charged by the number of distinct missing turns with an atomic SQL check. Keep upstream concurrency bounded at four and total request counting time bounded at 12 seconds. Use no retries during quotation or admission. Return a safe retryable error for timeouts, 429s or malformed responses, with no credit hold. A durably accepted idempotent replay bypasses counting. Count outside transactions and recheck admission under lock. Add tests for reuse, misses, rotation, expiration, cross-org separation, rate-limit races and fail-closed behavior.

### Resolution and release gates

The operator approved bounded payloads and the full 8,192-token model allowance. Remove the 6,963-token admission requirement. The v2 path may proceed locally using verified spoken-text counting semantics and mocked provider access. Release still requires exact provider token-cap evidence, production tokenizer quota and credential isolation, resource verification and separate activation approval.

## Milestone 1A implementation and checks

The local planner accepts ordered dialogue, normalizes spoken text, rejects invalid speakers, duration and request-size limits, calculates one credit quote, and snapshots ordered calls using the full 8,192-token input allowance. It includes per-call forecast, modeled maximum and reservation. The v2 replay digest binds normalized turns, voice mapping and credit authorization. No runtime route or live configuration selects v2 at this milestone.

The initial independent review found mutable plan references, a sparse-count bypass, missing per-call evidence and an incomplete replay test. Fixed all four by freezing detached data, validating each indexed count, persisting call evidence and pinning a canonical digest with field sensitivity checks. Focused Vitest passed 11 tests across the new planner and existing admission files. TypeScript, targeted ESLint and whitespace checks passed. Independent re-review was requested before moving on to cache and API work.

The independent re-review cleared all four findings. It then caught the pre-count byte check using a one-digit placeholder when the real minimum output cap uses two digits. Corrected it and added tests at 32,768 and 32,769 serialized bytes. The reviewer verified the fix and all 12 focused tests passed.

## Milestone 1B implementation and checks

Added migration `0016_tts_token_count_cache`, runtime grants, short-lived organization-scoped HMAC entries, atomic cost-free counting quota, bounded per-request fan-out, and fail-closed tokenizer access. Local quote and admission reuse the same planner and credits-only public result. The injected v2 route checks authorization before counting, repeats it under the org lock, verifies the pricing version and commits a v2 job plus one wallet hold. No deployed handler supplies the v2 runtime dependency.

Applied the migration to the marked local Phase 1B PostgreSQL fixture. Focused Vitest passed 24 tests across real PostgreSQL admission, quote-to-admission cache reuse, per-org quota/tenant isolation, execution gating, legacy behavior, planner, and mocked tokenizer transport. TypeScript, ESLint, Drizzle journal validation and whitespace checks passed. Generated OpenAPI and frontend types. Independent review is required before moving on to durable provider execution.

The next accounting slice will exercise the parent-attempt budget and call transition functions on real local PostgreSQL before wiring SQS continuations. During a partially completed job, the parent attempt can have both committed provider cost and reserved exposure. Accounting diagnostics must count each independently. Tests must demonstrate that an unknown middle call preserves only its share after refund and that duplicates cannot advance the call index or claim funds a second time.

The 1B review found a pricing publication race, a deadline that depended on cooperative cancellation, a shared database fixture contaminating v1 pricing, untested cache/replay races, missing frontend forwarding, and expiry cleanup that depended on new cache fills. Added a parent pricing row lock in migration `0017`, enforced the deadline by racing aggregate completion against abort, moved tests to a fresh disposable database, extended cache and replay checks, and added local-only typed forwarding and bounded Scheduler cleanup. The focused rerun passed 28 tests with real local PostgreSQL and mock provider access. Backend and frontend TypeScript and targeted lint passed. Re-review requested before the next milestone.

The next re-review asked for a funded, observably blocked pricing race and a provider-lock expiry test. It also found the fixed cleanup batch was too small for the default write allowance. Added both race cases and tested pruning 1,200 expired entries without a cache fill. Cleanup now uses bounded batches within the existing maintenance deadline, and active organizations also prune opportunistically after cache writes. The final rerun passed 30 focused tests and the isolated scheduled Worker purge test. TypeScript, lint and bundle generation passed.

The final targeted 1B re-review confirmed both lock-race regressions and multi-batch cleanup. No 1B blockers remain.

## Milestone 2A implementation and checks

Migration `0018_dialogue_call_accounting.sql` adds fenced durable call records, a continuation deadline, the whole-job budget transaction, per-call metering and provider incident handling, and synthetic checkpoint and recovery transitions. The shared budget diagnostic now handles known provider spend and open exposure on one parent attempt. The existing wallet release helper is reused, and the v1 Worker path continues to select v1 jobs.

Disposable real PostgreSQL tests exercise competing whole-plan reservations, duplicate claims and stale tokens, UTC rollover, refunds with uncertain exposure, measured final duration overflow, provider overage pause and cost reconciliation totals. All 35 focused tests passed, with TypeScript, lint, Drizzle validation and whitespace checks. An independent review is in progress. Queue continuation, audited late cost, verified checkpoint storage and WAV finalization still need their own implementation and review.

Broader regression verification also passed 98 tests across all Phase 3 files, the legacy Gemini Worker adapter and dev preview. These used isolated PostgreSQL and emulator services. No new pricing policy or provider call was activated in the deployed environment.

The 2A review found three accounting or schema defects and a missing crash/expiry regression. Matched the v1 lease floor, tightened the READY frame constraint, and added parent-to-child balance reconciliation. Added PostgreSQL assertions for child cost/exposure drift, an undersized lease, a null-frame checkpoint, an expired submitted lease, a fixed reconciliation window, and a budget-row lock held past rate expiry. The expanded local suite passed 115 tests across Phase 3 and selected Gemini, admission, and tokenizer unit tests. TypeScript, ESLint and Drizzle validation passed. The independent re-review is pending.

Independent re-review cleared the remaining parent-budget diagnostic finding. The final focused PostgreSQL run passed 17 tests.

## Milestone 2B implementation and checks

Migration `0019` and the local Worker seam add missed-continuation repair, DLQ resolution and one audited late-cost reconciliation for an unknown call after refund. The deployed handler supplies no dialogue executor. The first complete run passed 19 focused PostgreSQL tests and 76 tests across Phase 3 and selected dialogue and Gemini units, using bundled Lambdas and local emulation. TypeScript and targeted ESLint passed. Independent review is open.

The independent review found a missing terminal DLQ refund and audit, repair-batch starvation, a dispatch-pause bypass, audit actor impersonation by the runtime role, and incomplete Worker and database assertions. Fixed the terminal transaction and audit, prioritized due recovery separately from wakes, isolated per-job errors, gated wakes, and made late-cost correction owner-only. Tests cover Worker routing during pause, durable DLQ retry, concurrent wake tickets and stale acknowledgments, and exactly-once prior-month late expense after a customer refund. The final local suite passed 79 tests, including 22 in the dialogue PostgreSQL file. TypeScript and ESLint passed. Re-review requested.

Re-review confirmed the terminal refund, pause, owner-only RPC and expense totals. It found that a persistently failing oldest job could still occupy a one-row recovery batch, and runtime inserts into the general audit table could forge reconciliation evidence. Failed jobs now rotate behind other due jobs, and the database limits reconciliation receipts to the owner of the audited RPC. Regressions exercise the one-row batch across sweeps and reject a forged receipt.

The second re-review cleared both findings. The final run passed 79 tests, including 22 dialogue PostgreSQL cases, plus typecheck, targeted lint and whitespace checks. Milestone 2B is clear locally.

## Milestone 3A adapter and WAV primitives

The local adapter submits the planner's single ordered call with its exact output cap and one bounded HTTP request. It preserves confirmed input and output usage for incomplete, over-limit or invalid audio. Pending live cap evidence, output exactly at the cap is treated conservatively as unusable even with a completed response. Missing or unsupported billing metadata leaves cost unknown. Dialogue WAV inspection and header generation use exact 24 kHz PCM frames and preserve the legacy 120-second path. The 38 focused tests cover the dialogue request and response, mocked loopback transport, 240-second dialogue input, 540-second boundary and PCM compatibility. TypeScript and targeted ESLint passed. This slice leaves the injected adapter disconnected while the Worker storage, assembly and settlement are built and verified.

Review found that malformed output fields could discard valid usage and that transport used the whole-job bound for every call. Usage is now read independently. The remaining-frame allowance bounds response bytes and PCM, and a one-frame overflow retains complete usage. An oversized response with unreadable usage remains unknown. The 39-test targeted rerun passed. Independent re-review requested.

Independent re-review cleared both findings. Resume at fenced Worker checkpoint storage, recovery, ordered WAV assembly, and final credit settlement. Run the complete local release checks and independent review before preparing Sydney dev-preview deployment.

## Milestone 3B Worker storage, recovery and settlement

Operator decisions: speech is generated as up to 12 sequential calls of at most two speakers each, because single-request multi-speaker generation supports at most two prebuilt voices. The Worker joins the calls into one WAV. Billing still uses the measured final duration under the protocol. Returned audio is assumed not to be corrupt, so no corrupt-output path is modelled. If a metered call's segment is missing from storage after a crash, the job is refunded at once. If the segment is present, the job resumes. The executor runs only locally, behind `LOCAL_DIALOGUE_WORKER_ENABLED=true` with mock providers and live generation off. The deployed handler stays unwired.

Migration `0021_dialogue_output_finalization.sql` adds three functions. `claim_dialogue_output` takes a fresh output fence over an expired lease. It works in checkpoint mode for the first METERED call, or in finalize mode once every call is READY and the attempt succeeded. `fail_dialogue_output` rejects a missing segment and releases the hold. `settle_dialogue_output` checks the verified WAV's bytes, SHA-256 and frame total against the READY checkpoints. It then charges `min(hold, ceil(frames × credits_per_unit / 1,440,000))`, writes the SETTLE ledger entry and VERIFIED_WAV asset, and completes the job in one transaction.

`recover_dialogue_execution` and the repair sweep give stored output one reconciliation window, measured from the end of its last lease and capped at one window after the continuation deadline. The execution configuration now rejects a Worker lease longer than one reconciliation window, so a lease taken just before the deadline always ends before that cap.

The Worker writes each segment to `calls/NNN.wav` with a conditional put and reads it back to verify. It assembles `original.wav` in ordinal order and verifies it by readback. It then writes a schema version 2 manifest before settling. Segment cleanup is best-effort. The storage inventory keeps segments for live jobs and removes terminal orphans after one hour.

Final local checks passed: 780 unit tests and 73 PostgreSQL tests across Phase 2 and Phase 3, including 29 dialogue cases. The dialogue cases cover executor end-to-end runs with mocked Gemini, stored-segment recovery, immediate refund without a second provider call, the hold cap and the lease-anchored window. Also passed: Lambda bundling, TypeScript, ESLint, Prettier and Drizzle validation. Run one file at a time with `--no-file-parallelism`, the integration suite passed 191 of 192. The one failure needs the separate root-compose PostgreSQL on port 55432, which was not started. A parallel run fails about a dozen tests, because the files share provider and budget rows in the stack database.

Independent review found that the output window was measured from the continuation deadline, not the lease. Re-review then found that the cap could fall before a long lease ended. Both are fixed and covered by the new PostgreSQL and unit cases.

Release gates before Sydney dev-preview:

- The DLQ terminal path refunds without checking storage.
- Measure the 4-second S3 client timeout against a 26 MB final put, and the memory used by in-memory assembly.
- The Worker role already has `s3:ListBucket` (`infra/src/platform-stack.ts`), so a missing segment returns 404 and is refunded. Outside the dev preview that grant has an `s3:prefix` condition. The S3 documentation does not say whether that condition still yields 404 on GetObject, so confirm it at deploy time. A 403 retries, so the result is safe either way.
- The inventory classification SQL is not yet exercised on real PostgreSQL.

## Milestone 3C local completion

Operator decisions:
- Real Gemini TTS runs only for jobs started with Generate in the local frontend, through `scripts/local worker --gemini`. Every automated test uses the mock provider.
- Token counting uses Gemini countTokens, which is free and runs no inference. It falls back to a conservative local upper bound, and approximate counts are never cached as real counts. Since Milestone 3D the fallback serves estimates only; job admission needs real counts.
- The final WAV is streamed on the server, holding at most one segment at a time.
- The local database was reset to clear integration-test residue.

Release-gate changes:
- The final WAV is now streamed with a known length, `IfNoneMatch: "*"` and an S3 SHA-256 checksum. It is verified by a streamed readback. A failed or aborted upload publishes nothing, and the next run restarts from the stored segments.
- The final upload and readback time out at 4 s plus 1 s per MiB, capped at 60 s.
- Migration `0022` makes `resolve_dialogue_dead_letter` return `DEFERRED` when stored output can be claimed. The job keeps its hold, and the existing output recovery then checks storage before any refund.

Local enablement:
- The API turns on dialogue only for `LOCAL_PHASE2` outside Lambda.
- A new job gets its first wake straight from admission.
- `scripts/local seed-dialogue` adds the schema 2 price with Gemini's 30 prebuilt voices. Voice names and descriptions were checked against Google's speech-generation page.
- `scripts/local worker [--gemini]` runs every call and the finalization.
- The frontend local mode serves a static `gemini-3.8-flash-tts` catalog, sends schema 2 requests, enforces 24 turns (12 since Milestone 3D) and the 16 KiB request limit, and exports MP3 up to 540 s.

Local checks passed:
- Backend unit tests: 904. Phase 2 and Phase 3 PostgreSQL: 77, including 33 dialogue cases.
- Integration, run one file at a time: 191 of 192. The one failure needs the separate PostgreSQL on port 55432.
- Frontend: 43 tests, plus lint, typecheck, Prettier and builds in both Cognito and local mode.
- Backend typecheck, lint, Prettier, Drizzle and Lambda bundling.

An end-to-end run through the local gateway and mock Worker settled a three-speaker, two-call job:
- Measured length 290,400 frames (12.1 s), charged 101 credits against a 688-credit approximate-count hold.
- The downloaded WAV matched the expected 580,844 bytes and format.
- Maintenance reported zero wallet, budget or attempt mismatches.

An independent review found no blockers. Fixes from that review:
- A limit error from approximate counts now returns a retryable `TOKEN_COUNT_UNAVAILABLE`, not `MODEL_INPUT_LIMIT`.
- Segment put and read timeouts scale with object size.
- The counter key is exported only to the commands that create the API container.

Accepted residual notes:
- A wrong `original.wav` already in storage blocks settlement until the bounded deadline refund.
- With `--gemini`, every dialogue job in the local queue uses real Gemini. Only API-created jobs reach the shared local database, because tests use throwaway databases.
- Store tests use a fake S3 client. Emulator behavior was probed manually: checksum mismatch returns 400, an existing key returns 412, an aborted body creates no object.

After the fixes:
- Backend unit tests: 922.
- PostgreSQL: 77. Integration: 191 of 192.
- A four-speaker local job settled 120 credits with zero invariant mismatches.

Integration tests write into the local database, so reset it before manual frontend testing.

Backend OpenAPI and frontend schema regeneration showed no drift. Infra tests passed 10 of 10, and offline `cdk synth --no-lookups --strict` succeeded.

Remaining before Sydney dev-preview:
- Migration rehearsal on a v1-populated clone.
- Deployed metrics.
- The separately authorized paid canary.

## Milestone 3D billing hardening (local)

Scope: the critical jobs only. Alerts for modelled-bound violations (§5) and the local load test (§2) are deferred. Autoplay was dropped.

- **Real counts only for holds (BILLING_PROTOCOL.md §6).**
  - `POST /jobs` for dialogue now refuses with 503 `TOKEN_COUNT_UNAVAILABLE` ("Could not count this script's speech exactly. Try again shortly.") when the counter has no key. The refusal comes before any count, hold or write, so the Idempotency-Key stays unused.
  - Admission counting no longer receives the local fallback: a counter failure answers 503.
  - Estimates may still be approximate, and only real counts are cached.
  - Local Generate needs a key in `backend/.env`.
- **Settlement crash tests on PostgreSQL.** Three crash points: after the manifest but before settle, after settle but before cleanup, and a settle that commits but loses its response.
  - Each recovers with exactly one RESERVE and one SETTLE, the correct wallet, one asset and zero invariant mismatches.
  - Redelivery is acknowledged as skipped. The DLQ records TERMINAL after settlement and DEFERRED before it.
  - The leftover-segment sweep removes only checkpoints.
  - No product bug was found.
- **Migration rehearsal** (`tests/phase3/migration-rehearsal.test.ts`):
  - A throwaway database is migrated to 0020 and seeded with the scenario seed plus v1 jobs in every state, at two prices. 0021, 0022 and the grants are then applied.
  - Every row, sequence and balance is byte-identical afterwards.
  - Only the five dialogue functions change. All are SECURITY DEFINER and not executable by PUBLIC.
  - In-flight v1 jobs end with exactly one SETTLE or RELEASE at their admitted price.
  - A fresh 0000–0022 install matches the upgraded schema and grants.
  - Leftover rehearsal databases older than an hour are swept.
  - Not covered: v2 dialogue rows predating 0022. A database migrated from `main` before the 0015→0020 rename re-applies an identical `CREATE OR REPLACE`.

Review (§7): an independent re-review found no blocker. Its fixes were applied: a DLQ step in the before-settle crash test, stale wording, and the rehearsal database sweep. One design note was kept: a counter failure at admission still spends rate-limit quota.

Checks:
- Backend unit 929. PostgreSQL phase 2 and 3: 85 (dialogue 36, rehearsal 5).
- Integration 191 of 192 (the port 55432 prerequisite).
- Lambda 3 of 3; typecheck, lint, Prettier and Drizzle clean.

Open before customers: the credit denomination decision (§1), deployed wiring, alerts (§5), the load test (§2), and the operator-run deploy and canary.

### Operator decisions after Milestone 3D (2026-12-11)

- Credits stay 1 credit = 1 paisa; existing balances are not converted. The price stays ₹5 per minute. Margins were checked at the January 2027 rates of $1/$18 per million tokens, which the local rate card already uses.
- The monthly Gemini budget is $50 and must stay configurable. Production counting uses a separate API key in the same Google project.
- Alerts go by email (SNS). Rollout starts with internal accounts. The operator-run paid canary is capped at $0.30 in total.
- **12 turns per job, permanently** (`dialogueTurnCeiling`). A price may lower this, never raise it. The frontend enforces 12 turns and 12 speakers. With 12 turns a plan needs at most 6 calls; `maxCalls` stays 12.
- **Counting retries and fallback** (BILLING_PROTOCOL.md §6 amendment):
  - `countTokens` is retried three times per turn inside the request (200/400/800 ms), each retry claiming rate-limit quota, all within the request timeout.
  - If it still fails, estimates and admission use the UTF-8 bytes + 8 upper bound, uncached.
  - An upper bound over a limit answers 503 `TOKEN_COUNT_UNAVAILABLE`.
  - No-key local mode still refuses admission.

### Sydney dev-preview readiness audit (2026-12-11)

The code at `d058fb7` matches remote `main` at `b06fe64`. The local phase suites, populated `0020` to `0022` rehearsal, and 192 integration checks passed. A separate scratch database advanced from the recorded Sydney baseline `0015` to `0022` and received the runtime grants. A populated rehearsal from an isolated copy of the actual Sydney dev branch remains open. The existing Worker now queries `dialogue_calls` and `tts_token_counts` during scheduled maintenance even while dialogue and paid generation are disabled, so a v1-only refresh also needs the schema and grants ahead of the Worker update.

The standard `scripts/local test-arm64` exits with `ERR_MODULE_NOT_FOUND`. The bundled test now imports the local gateway, while the container mounts only the two bundles and the test file. All four checks passed in the same pinned ARM64 image with the gateway and its `jose` dependency mounted read-only. Repair the standard test entry point before release.

Deployed v2 admission, dispatch, continuation, DLQ and recovery still need the dev-preview wiring described in Milestone 4. Confirm the isolated branch lifetime, test private S3 checkpoint recovery and largest-WAV runtime bounds using the target role and configuration, and verify tokenizer quota and credential isolation. The operator runs any paid canary after confirming the model limits, current rate card and budget and approving the exact job and exposure. Deployed independent review remains open. See [session evidence](../../SESSION_LOG.md#2026-12-11--sydney-dev-preview-readiness-audit).


### Sydney dev-preview implementation

Scope is Phase 4's deployed TTS path and Phase 5's signed-in Speak preview. Preserve single-voice v1 and its active rates. Install the existing additive migrations and grants ahead of either new Lambda. The existing tables, two Lambdas and queues cover this upgrade.

1. Separate the local gateway socket test from the standalone ARM64 bundle suite.
2. Wire one explicitly selected Cognito organization to the Sydney preview's v2 quote/admission path through a dedicated countTokens secret. Keep network reads outside SQL locks. Keep idempotent replay and expiry independent of the admission gate.
3. Reuse the per-job AWS selector, global pause, and database fences for every paid call. Keep stored output recovery available during a pause. A paid canary price must reserve at least the full documented output window until cap behavior is verified.
4. Expose the v2 Speak request shape behind a separate Sydney-only frontend opt-in. Verify the version gate, service permissions, paused execution, spend arithmetic, and ARM64 bundles with existing suites plus focused regressions. Apply R7 before live activation.

Verification passed locally with 946 backend unit tests, 3 Phase 2 tests, 84 Phase 3 tests, 192 integration tests, 4 native bundle/gateway checks, 3 ARM64 bundle checks, 6 frontend test files and 10 CDK assertions. The 0015 rehearsal preserved a held synthetic v1 job, its wallet and its idempotent replay through 0022 and the runtime grants. The browser fixture selected two voices through the signed-in preview and received HTTP 202 for the ordered v2 request.

Independent review caught the disabled Cognito voice picker, a UTC rollover window between the durable claim and HTTP, and incompatible pass criteria for short audio and cap-reaching probes. Re-review caught a column permission in the cutoff query. The fixed query passed using the real restricted role. Final local re-review found no code blockers for the paid-off handoff. Record the state and results of the actual branch upgrade and hosted checks in the [operator handoff](../phase-4-dev-handoff.md#sydney-dialogue-preview-upgrade). The paid canary and deployed review remain open.

On December 11 the operator authorized the live Sydney dev database upgrade. The rolled-back rehearsal and committed upgrade both matched all 23 hashes and preserved existing job, wallet, artifact and spend totals. A separate `film_runtime` pooled connection verified the new permissions and returned zero wallet and budget mismatches. The paid-off AWS deployment reached `UPDATE_COMPLETE` and scheduled Worker maintenance returned zero wallet or budget mismatches. Live paid dialogue remains blocked on the CountTokens credential, v2 pricing and active Google project verification. [Live status and operator steps](../phase-4-dev-handoff.md#deploy-the-preview-with-spending-off)
