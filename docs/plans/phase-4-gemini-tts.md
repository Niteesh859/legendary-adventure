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
