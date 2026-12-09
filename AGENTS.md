# AGENTS.md — AI Film Assets Platform

## Mission and authority

Build a credit-based AI media asset workspace for filmmaking businesses and creators. MVP: personal organizations, private explicit projects, Gemini TTS, original WAV + playback MP3, manual credit grants. Keep team-ready ownership and provider abstractions; defer team features, Voice Design until validated after TTS, OpenRouter SFX/BGM, payments and non-audio services.

`PROJECT_CONTEXT.md` is the authoritative product and technical specification. Read it in full at the start of a new implementation session, especially §3.1 (approved project/artifact contract), §18–19 (checklists), §20 (progress). It is intentionally not pasted into this file. Earlier PDFs and handoff documents predate §3.1 and must not override it. `RULES.md` describes implementation safeguards, `PLANS.md` describes how to plan work, `SESSION_LOG.md` records detailed evidence, and `PROMPT.md` provides reusable task entry points. Read the relevant rules and current plan before editing. If instructions or observed code conflict with approved requirements, report the discrepancy and resolve it explicitly; do not silently rewrite the architecture. User-approved changes must be reflected in the specification and, when material, an ADR.

## Start every session

1. Locate Git root; inspect `git status --short`, relevant files, existing instructions and current package scripts. Preserve all unrelated/user changes. Do not assume the repo is still empty.
2. Read the specification and last relevant session entries; identify earliest unmet prerequisite for the requested task. Verify existing evidence before trusting checked items. Read any active plan and applicable ADR.
3. State a small implementation scope and acceptance tests; use a durable execution plan for schema, finance, auth, workers, infrastructure or multi-module changes. Implement the requested milestone, not unrelated future phases. Default assignment: Phase 0, then infrastructure/backend foundations; frontend skeleton only until needed.
4. Prefer actual working code with tests over scaffolding-only claims. Use local/mock execution by default; stop at real external approval boundaries but continue independent local work.

## Repository architecture

One Git repository; independent pnpm packages in `frontend/`, `backend/`, `infra/`. Next.js/React/TypeScript on Vercel; Express 5/Node.js 26 on API Lambda; native Worker Lambda for SQS generation, DLQ and EventBridge maintenance. AWS Sydney (`ap-southeast-2`), private S3, Cognito Google OAuth preferred + email/password, Neon PostgreSQL with Drizzle and `pg`, AWS CDK v2. No extra Lambda, NAT, Redis, generic outbox, Step Functions or microservice split without approval. Use shared backend business logic, not Express in worker events. Frontend never directly accesses DB or provider APIs.

## Non-negotiable correctness

- Explicit authorized ACTIVE project on generation; organization is the tenant boundary. Scope every resource by authorized organization/project and enforce database relationships. No implicit project, public links or cross-project moves.
- PostgreSQL is authoritative; SQS at-least-once delivery is only a wake-up. Commit durable job + credit/storage reservations first, then dispatch. Maintenance repairs missed dispatch. Atomic claim and execution token fence stale writes. Never perform a network call inside a DB transaction.
- Integer credits, micro-USD and bytes; no floating-point money. Append-only ledger, immutable pricing snapshot, atomic reservation/finalization, one terminal settlement/release, no negative balances. Provider spending and customer credits are independent. Unknown expense is not zero. No automatic paid regeneration after submission.
- One logical TTS asset with both immutable WAV and MP3 variants; verified checkpoints, manifests and bounded local encoding. No partial visibility. Default decimal 5 GB quota per org. Release used bytes only after physical deletion confirmed; preserve financial tombstones and versioned HMAC idempotency evidence while erasing creative data.
- Verified access tokens and memberships; platform-admin permissions separate. Private S3; sign selected object locally after authorization, browser fetches directly from S3. Secrets server-only; no prompt, signed URL, token or key in logs, queues or client bundles.
- During phase development, the operator personally executes all AWS deployments and mutations. Obtain explicit approval before any live AWS access, including read-only checks. Prepare and verify infrastructure locally, then provide the operator handoff defined in RULES.md R5.
- Do not deploy to other services, create billable resources, call live paid AI, modify production data, push or commit without operator approval. Do not disable sandbox/approval controls. Never bypass an explicit approval gate by using a different tool or script.

## Implementation standards

Strict TypeScript, Zod at trust boundaries, predictable safe errors, parameterized SQL, explicit transactions and stable lock order (see §3.1). Keep packages independent with pinned compatible versions and lockfiles. Prefer small feature modules, explicit dependency boundaries and no speculative framework. Use versioned OpenAPI as frontend/backend contract; change schema, generated client and tests together when relevant. Migrations must be reviewable and backward-compatible; never auto-migrate on Lambda startup.

## Verification and session close

Run applicable lint, typecheck, unit tests, integration tests and builds using actual package scripts. For financial races/tenant constraints use real PostgreSQL (Testcontainers/local isolated DB), not just mocks. For AWS configuration run CDK assertions and synth without deployment. Test duplicates, crashes and failure paths; mock AI in automated tests. Report exact commands, exit status/counts and unrun checks honestly. Update §18/19 only when the corresponding implementation and acceptance criteria are evidenced; append a concise row to §20 and a detailed entry to `SESSION_LOG.md`. Update active plan and relevant docs; no fake completion. End with changed files, evidence, remaining risks, blockers and next smallest task.

## Code Review Rules

Flag tenant bypass, credit/storage double settlement, missing fences or idempotency, paid-call retries, premature publication/deletion/quota release, unknown provider expense treated as zero, secrets/creative data leakage, incompatible schema changes, and unauthorized cloud operations. Require a concrete repro or failure scenario and a test for material findings. Formatting belongs in lint, not review noise.

## Local-first development
Use the approved Phase 1B environment in LOCAL_DEVELOPMENT.md for local AWS integration. Run local clients with isolated emulator credentials, explicit loopback endpoints and mock AI. Phase 1A remains the deployment contract. Cloud acceptance is deferred until specific operator approval.
