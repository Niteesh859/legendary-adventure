# Phase 4 — Gemini TTS backend

The operator approved initialization on 2026-12-09 after the Phase 3 local review. This phase implements the Gemini TTS backend vertical slice in [PROJECT_CONTEXT.md §18–19](../../PROJECT_CONTEXT.md). An authorized job should generate one verified private original WAV, settle credits once, and retain separate evidence of provider expense. Keep optional same-organization projects, existing trash and purge rules, and the same API and Worker Lambdas. Voice Design, provider fallback, payments, frontend MP3 conversion, and production rollout are outside this phase.

## Starting point

The working tree contains existing tracked and untracked Phase 3 work. The Worker currently uses [mock execution](../../backend/src/modules/jobs/mock-execution.ts) and [mock output](../../backend/src/modules/jobs/mock-output.ts). Those paths support fenced submission, conservative exposure, verified checkpoints and settlement, but generate synthetic audio and usage. Preserve the signed gateway and [mock API walkthrough](../api-developer-guide.md). Continue to use PostgreSQL 17.7 and the AWS Emulator locally. Architecture and data retention follow [ADR 0003](../adr/0003-optional-projects-wav-retention.md).

## Milestones

| Milestone | Acceptance evidence |
| --- | --- |
| 1. Initialization | Recheck the local unit and Phase 3 suites. Record the candidate model, endpoint, documented WAV and pricing, and the approval boundary in [provider spike notes](../provider-spikes.md). |
| 2. Authorized provider spike and pricing decisions | On an explicitly approved dev Google project, run a bounded synthetic sample with one pinned SDK, collect format, usage, latency, account quota and billing evidence, then propose the production pricing policy and limits for operator approval. Verify the model and exact endpoint, single-speaker voice, request deadline and recovery behavior before enabling them. |
| 3. Adapter and audio validation | Add a Worker-side adapter and configurable approved prebuilt voice catalog. Use synthetic responses to exercise valid native WAV preservation, malformed and oversized responses, absent usage and audio, timeout and ambiguous outcomes. Prove the chosen HTTP transport makes one submission with automatic retries disabled. Verify model and voice allowlists at admission and before submission. |
| 4. Reconciliation and local vertical slice | Use actual usage fields with a versioned billing policy and independent provider spend accounting. On PostgreSQL 17.7 and the emulator, exercise concurrent cap checks, duplicate delivery, stale fence, lost submission response, checkpoint recovery, one settlement or release, and authenticated download of the exact WAV bytes. Verify pricing-version transitions, unknown expense, and retention across purge. |
| 5. Approved dev acceptance and review | With separate approval, verify the two deployed handlers, queue, private S3 playback URL, settlement, billed usage and Worker duration and memory using a bounded dev sample. Record observed account quota, spend controls and outstanding acceptance items. Run one independent read-only phase review at medium reasoning, address in-scope blockers, rerun affected tests, and request re-review before asking to start Phase 5. |

## Execution and recovery

Keep PostgreSQL authoritative. Preserve the organization → project → job → attempt → provider control → budget order wherever those locks are needed. Commit the fenced submission and spending reservation before contacting Gemini. Persist outcomes only under the current execution token. A timeout, lost reply or ambiguous provider disposition after submission keeps conservative exposure and enters bounded reconciliation. Release customer credits at the documented terminal deadline if no asset can be published. Preserve provider expense evidence independently, including when billed usage arrives after a refund. Avoid storing provider payloads in evidence or logs.

Validate and bound the response before checkpointing. Store successful native WAV bytes unchanged. Verify the object and manifest before publishing and settling. Use mocks for network, S3 and provider failures, and real PostgreSQL for transaction and concurrency assertions. Retain the existing public API shape unless the approved implementation requires an explicit OpenAPI and generated client change.

For local rollback, disable real model admission and submission, retain ledger and attempt evidence, let existing recovery resolve authorized work, and keep additive migrations in place. For dev acceptance, document exact operator commands, target account and Sydney environment, expected impact, verification and rollback under RULES.md R5 before any AWS operation. Dev authorization remains pending.

## Initialization evidence

On 2026-12-09, `pnpm --dir backend test` passed 9 tests and `pnpm --dir backend test:phase3` rebuilt the bundles and passed 32 tests against local PostgreSQL and the AWS Emulator. The first sandboxed run hit a socket restriction. Both suites passed when rerun with local socket access. The [spike record](../provider-spikes.md) tracks the public contract and open evidence for live capability, billing, and Worker performance.

The [standalone spike probe](../../backend/scripts/gemini-tts-spike.mjs) passed its loopback suite and completed one authorized paid request on 2026-12-09. The [spike record](../provider-spikes.md) includes live WAV, usage and latency evidence. The native WAV has a `C2PA` ancillary chunk. Include ancillary-chunk acceptance and original byte preservation in local adapter tests. Account quotas, actual invoiced usage, pricing decisions and SDK validation remain open.

## Local integration and operator verification

The operator approved proceeding with the default credit policy and one additional authorized paid call, up to USD 0.16, for an emulator verification. Record the unmatched dashboard charge as an outstanding billing observation. Use the existing integer duration-based credit policy, buffer, reservation cap and failure refunds for the local Gemini fixture. Track a separate rate-card expense estimate from the reported tokens, with an independent conservative budget hold. Keep the provider disabled in ordinary local startup. Commercial policy stays open.

Extend the additive SQL guards and existing Worker to select a provider from the immutable admitted snapshot. Use direct unary HTTPS as in the successful probe. Before a live call, require a local dev Worker scoped to one admitted job ID, the validated model and voice, and an effective rate card with bounded exposure. Verify native WAV structure and bytes before checkpointing. Store only bounded usage evidence and use the existing manifest and verified publication path. Run a deterministic Gemini fixture through PostgreSQL and emulated SQS and S3 first. Then notify the operator and run the signed API verification with the single approved paid request. Stop sending after that attempt regardless of the outcome.

### Signed API and emulator evidence

On 2026-12-09 migration 0013 upgraded the marked PostgreSQL 17.7 database. From the [signed local API](../api-developer-guide.md#verify-gemini-tts-with-the-emulator), a new scratch organization received ten credits, a quote of two with a maximum of three, and HTTP 202 for job `d5ad1352-1123-4d4b-8f01-00159f0a399b`. The admission reserved three credits and committed the snapshot before SQS acknowledged dispatch.

One approved Worker call used the isolated emulated queue. The job completed with one attempt, an estimated platform exposure of 151,552 micro-USD before submit, a rate-card expense of 499 micro-USD based on 8 input and 55 output tokens, and zero remaining exposure. The 2.180-second output would cost four credits under the fixture, so the charge capped at the three authorized credits. The ledger contained one RESERVE and one SETTLE, and the final wallet was seven available and zero reserved. A matching replay returned the same settled job.

The emulator contained one 112,400-byte original WAV and one manifest for the attempt. The signed download returned HTTP 200, the unsigned request returned HTTP 403, and the SHA-256 matched the manifest and database. The WAV decoded as 24 kHz mono PCM16. Both isolated SQS queues were empty at readback. Gemini submission was disabled afterward.

Final local runs passed 17 unit tests, 35 Phase 3 integration cases including Gemini-specific success and failure paths, 2 Phase 2 tests, 1 PostgreSQL baseline, 2 Lambda bundle smoke tests, and the signed gateway and emulator harness. The initial regression run exposed the older mock admission fixture's dependency on its original lock function. Preserving that entry point restored compatibility. No invoice match is required for this local integration, per operator direction. The code accounts for reported usage using the pinned rate card. Account quotas, cloud Worker configuration and deployment, measured deployed resource use, and independent review of the completed phase remain open.

## Deployed dev preparation and review

Prepare the same two Lambda bundles for a dev-only CDK opt-in. Use the existing SSM namespace for the pooled database URL, the API digest keyring, and the Worker-only Gemini key. Keep the default stack in wiring mode. The opt-in must still require an explicit operator approval for the single smoke job and its exposure ceiling in SSM. Only the Worker reads that setting, and PostgreSQL remains responsible for durable claims and budget limits. Reuse the existing S3 checkpoint, SQS sender, DLQ and maintenance functions. Verify defaults, IAM and event mappings in CDK assertions, and verify preflight and disabled paths with mocked services. Provide exact deployment, readback and rollback steps under R5. Independently review the resulting Phase 4 changes and keep the live gate open until the operator supplies deployed evidence.

The [operator handoff](../phase-4-dev-handoff.md) targets the designated Sydney dev account. The provider transport is direct Node HTTPS using the pinned runtime. The initial local structural benchmark parsed base64 and verified a synthetic 120-second, 6,022,144-byte WAV in 16 ms with 108,328 KiB Node process peak RSS, including the fixture and TS loader. Deployed Lambda REPORT duration and memory remain separate measurements. Local tests cover the deployed Worker routing branch with an injected provider and emulated SQS and S3. Both stack variants synthesized with credentials disabled and no live lookup.

## Independent review and disposition

The read-only reviewer inspected the full Phase 4 code, approved requirements, ADR 0003, migrations, API contract, IAM and CDK, handoff and test assertions in a separate context at medium reasoning. The initial review found no critical or high-severity issues. Its findings and the re-review disposition follow.

| Severity and classification | Finding | Verified disposition |
| --- | --- | --- |
| Medium, confirmed | Deterministic preflight rejection could leave provider exposure for a request that was never sent. | The adapter records a known rejection. PostgreSQL verifies no transport call, zero provider exposure and exactly one credit release. |
| Medium, confirmed | A transient Gemini HTTP 429 delayed the customer refund. | Migration 0014 makes the credit release immediate and retains unknown provider exposure. The Worker emits throttling and terminal failure metrics. |
| Medium, potential race | Different providers could authorize across UTC rollover without seeing an uncommitted prior-month hold. | Migration 0014 serializes global budget authorization before choosing the month. PostgreSQL exercises the shared lock and prior-period exposure. |
| Medium, unverified | Production adapter transport limits, native checkpoint rollback and Gemini price rollover lacked direct evidence. | Loopback and emulator cases verify one request under timeout and oversize, recovery of identical WAV bytes, and settlement against the admitted rate version. |
| Medium, confirmed | Maintenance could emit a false zero for unchecked ledger invariants. The heartbeat alarm was disabled in preview and redispatch continued during a pause. | Preview enables heartbeat actions, omits the unchecked ledger metric and continues expiry and recovery during a redispatch pause. |
| Low, confirmed | First-deploy KMS ordering, dev account guards and administrator bootstrap were incomplete. | The handoff documents a baseline deployment, fail-closed identity and region checks, and dedicated administrator bootstrap and readback. |

On 2026-12-10 independent re-review of operator commit `f780e6b` and the working fixes found no remaining repository blocker. Final verification passed 22 backend unit, 39 Phase 3 PostgreSQL/emulator, 2 Phase 2, 1 PostgreSQL baseline, 2 Lambda bundle and 8 CDK assertion tests. The signed emulator harness, offline default and dev-preview synth, build, lint, types, formatting, Drizzle and OpenAPI drift checks passed. Migration 0014 applied to the marked local database.

The operator confirmed the Google console cap is configured and approved USD 10 as the default PostgreSQL cap per UTC month for deployed dev. The [operator handoff](../phase-4-dev-handoff.md#change-or-renew-the-monthly-cap) records how to apply and change it. The cap will be installed by the operator during dev setup. The paid Sydney acceptance run, account tier and quota evidence, deployed duration and memory, and alert delivery remain pending. Invoice matching is deferred. Authorized late-cost recording remains open, with unknown exposure retained. Phase 4's deployed gate remains open, and Phase 5 requires explicit approval.

## Original generation inputs

The operator approved one nullable `jobs.original_input` JSONB snapshot. Write the validated script and style before normalization, the selected voice and model and effective parameters in the existing admission transaction. Keep normalized execution and the HMAC unchanged. A matching replay must keep the first snapshot. Add a database guard against edits and restoration, and erase the original and normalized fields together through the existing verified purge function. The S3 manifest, queues, logs and public API responses continue to omit creative inputs. Existing rows remain nullable. The additive migration and purge behavior remain safe if an older API bundle is restored.

Verify exact decoded strings, typed parameters for mock and Gemini, immutability, admission rollback, replay after real purge and preservation for moved assets. Exercise the upgrade on marked PostgreSQL 17.7 and the purge path against the AWS Emulator, using mocks for generation. This work does not change the deployed acceptance authorization.

Migration 0015 applied to local PostgreSQL 17.7. The previous Gemini emulator job still reads as completed with a null original snapshot. All 22 unit and 40 Phase 3 integration cases passed, including exact whitespace, CRLF and Unicode preservation, canonical replay, database write guards, Gemini parameter rollover, and verified purge with moved-asset retention. Two Phase 2 tests, one PostgreSQL baseline, both bundle checks and the signed emulator harness passed. Lint, typecheck, formatting, build, Drizzle metadata and OpenAPI drift checks passed.

## Repository closeout

Independent read-only re-review of migration 0015, its source and assertions, and the USD 10 dev setup found no new repository blockers. Reran 22 unit, 40 PostgreSQL/emulator, 2 bundle and 8 CDK tests. The signed gateway/emulator harness and strict default and Sydney preview no-lookup synthesis passed. Rehearsed the [read-only curl and SQL evidence commands](../phase-4-dev-handoff.md#readback-and-pass-criteria) on the existing emulator job. They confirmed one attempt, one reservation and settlement, and a signed WAV with the expected SHA-256. The prior job predates the snapshot and retains a null original input, as designed.

The operator deploys Sydney dev, applies the approved USD 10 cap, and provides Google tier and active quotas before separately authorizing one hosted smoke. The live Worker, Cognito, queue, S3 and alerts remain unverified. No additional provider call, live AWS access, or hosted database change occurred during closeout. Phase 4's deployed acceptance gate and the explicit approval gate for Phase 5 remain open.

The first Sydney baseline deployment failed because Lambda rejected the 1,024 MB Worker against the account's 512 MB limit. Prepare an explicit 512 MB option for an account-scoped dev baseline with both queue mappings and Scheduler disabled. Keep the approved 1,024 MB default and fail synthesis if 512 MB is combined with preview, maintenance smoke or production. Verify both offline templates and document rollback recovery before the operator retries.

The Sydney baseline milestone passed on 2026-12-10. The operator approved the failed-stack removal and the baseline deployment. CloudFormation confirmed the new stack, both Lambdas, disabled triggers and paid controls, private asset bucket, enabled runtime KMS key, and healthy and protected HTTP routes. The original retained bucket survived. The nine CDK assertions and strict offline synth passed. See [live baseline evidence](../phase-4-dev-handoff.md#verified-sydney-baseline). The Neon migrations, USD 10 cap, runtime configuration, 1,024 MB preview eligibility, hosted smoke and final phase review remain open.

The dev database and runtime configuration milestone passed on 2026-12-10. Verified all 16 migration hashes, the December USD 10 budget with zero committed and held expense, pooled access with the restricted runtime login, and all three version-1 SecureStrings. Read back the stored URL through the application pool and confirmed health and disabled paid controls. See [dev configuration evidence](../phase-4-dev-handoff.md#verified-dev-database-and-runtime-configuration). Preview eligibility, runtime access from Lambda, Cognito, hosted smoke and final independent review remain open.

The operator authorized the Sydney memory probe and a preview deployment only upon acceptance of 1,024 MB. Lambda rejected the revision-guarded memory update with a 512 MB account ceiling. Readback verified the same baseline revision, disabled triggers and paid flag, and healthy API. The approved preview and its hosted checks remain blocked by the account memory ceiling. See [preview gate and recovery condition](../phase-4-dev-handoff.md#deploy-the-preview-with-the-paid-flag-off).

## Approved 512 MB Sydney preview validation

The operator approved validating the explicit 512 MB option for the Sydney dev preview. Extend the existing CDK memory option to preview when an explicit dev account is selected. Keep the 1,024 MB default and the existing restrictions for production and the standalone maintenance wiring smoke. Verify that the 512 MB preview has exactly two Lambdas, preserves the queue and scheduler configuration, and synthesizes both paid controls disabled.

Exercise the bundled Worker with a mocked Gemini response at the native WAV byte limit, using the approved 12-second preview policy, real local PostgreSQL and the AWS Emulator. Confirm byte-for-byte publication and capped credit settlement. Record peak RSS and duration for the isolated integration run. Hosted Lambda REPORT memory, runtime-role access and paid smoke remain separate acceptance checks. Local validation does not authorize changing the deployed preview.

Local validation passed on 2026-12-10. The 6,022,144-byte WAV fixture settled its three-credit hold and matched the original bytes on readback. The isolated run recorded 241,140 KiB peak host test-process RSS and 2.82 seconds elapsed, including fixture and test setup. All 10 CDK assertions, 22 backend unit tests, 41 Phase 3 integration tests and both bundle checks passed. Strict Sydney preview synthesis, types and targeted lint passed. The local template comparison found one added preview selector, no removed resources, and identical Cognito user pool, S3 bucket, SQS queues and KMS key definitions. The live preview and Lambda REPORT remain pending.

The operator separately approved deployment. The Sydney preview reached `UPDATE_COMPLETE` and readback confirmed 512 MB, both triggers, the schedule, and paid generation off. The scheduled Worker completed an empty inventory and PostgreSQL maintenance with zero wallet and budget mismatches, using 129 MB of its 512 MB and 515.38 ms at the Lambda REPORT. See [hosted preview evidence](../phase-4-dev-handoff.md#verified-hosted-512-mb-preview). The authenticated API, alert subscription and delivery, provider quotas and hosted paid WAV evidence remain open.

## Browser access check

The authenticated Sydney API accepted the approved synthetic Cognito user's scoped access token. A browser preflight to `/v1/me` from the configured localhost origin returned HTTP 401 because the JWT-protected `ANY` route matched `OPTIONS`. Add an unprotected `OPTIONS /v1/{proxy+}` route to the existing integration with an empty response. Keep all data methods protected and retain exact-origin CORS. Verify the CDK route and API response locally, then require hosted preflight and authenticated browser evidence after the reviewed deployment.

The approved SNS email subscription was confirmed. The test alarm transitioned, and CloudWatch reported that SNS refused its publish. Grant the CloudWatch service `sns:Publish` on the stack topic with the source account and exact stack alarm ARNs as conditions. Verify the synthesized policy before deployment, then retry the one authorized delivery after the alarm clears.

Both fixes passed 10 CDK assertions, 3 bundle checks, and strict offline synthesis. The operator approved deployment, and the Sydney stack returned to `UPDATE_COMPLETE`. Live preflight returned HTTP 204 and authenticated browser profile returned HTTP 200, while tokenless data methods returned HTTP 401 and the ID token and foreign organization returned HTTP 403. One confirmed SNS subscription was present and CloudWatch reported a successful publish for the test alert. The operator confirmed mailbox receipt. Gemini project quota evidence and the one-job paid smoke are pending.


## Deployed final review checkpoint

The [Sydney selected-job smoke](../phase-4-dev-handoff.md#verified-sydney-one-job-execution) completed once on 2026-12-10 UTC from a localhost-staged job. One RESERVE and one SETTLE closed the 3-credit hold. The WAV and its manifest matched PostgreSQL. The app metered 553 micro-USD, and the timestamp-correlated Worker REPORT recorded 3,832.49 ms and 132 MB. Both paid AWS controls were verified disabled afterward. Gemini admission remained enabled in the dev database.

The operator confirmed audible playback and successful download of the completed WAV from the signed-in localhost frontend. The Google project tier, numeric quotas and late-cost acceptance check remain open ahead of final deployed review under R7. The operator confirmed quota for the one call. Invoice matching stays deferred and late-cost recording remains open. Hosted Vercel OAuth, API and S3 acceptance is tracked separately in the frontend milestone. Prior repository re-review remains evidence for the code and migrations in its scope.
