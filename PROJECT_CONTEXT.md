# AI Film Assets Platform — PROJECT_CONTEXT.md

**Status:** Implementation specification and living project checklist  
**Revision:** 2026-12-07 — simplified MVP, two Lambda functions; approved project/artifact and storage contract revision  
**Audience:** Codex / coding agents and project developers  
**Repository starting point:** Empty repository (per team confirmation)  
**Current assignment:** Infrastructure and backend foundation first.  
**AWS region:** `ap-southeast-2` — Asia Pacific (Sydney), Australia.

## 0. Instructions for Codex

Read this entire file before implementing. It supersedes earlier architecture, pricing and handoff documents wherever they conflict. Section 3.1 is the approved project/artifact contract and governs all project, storage, output and deletion behavior. Treat user-confirmed decisions as requirements, proposed defaults as configurable, and open decisions as unresolved. Do not silently introduce new infrastructure or invent provider API capabilities or pricing.

- Inspect the actual repository and Git status before making changes. Preserve existing work and check off only verifiably completed tasks in §18.
- Work in small phases, with functional code, migrations, tests and documentation. Implement only the MVP now; later functionality is explicitly deferred. Start with Phase 0/1; do not build the full frontend or later AI services prematurely.
- At the end of each implementation session, update this file's checklist and progress log with files changed, commands run, actual test outcomes, blockers and next tasks. An unchecked item remains unchecked when tests cannot be run or when cloud resources are not provisioned.
- During phase development, the operator personally executes all live AWS changes and deployments. The agent needs explicit approval for any live read-only AWS access. Prepare and verify changes locally and provide the operator with the exact steps, target environment, purpose, expected impact, verification and rollback where applicable. See RULES.md R5.
- Deployments outside AWS, live paid AI calls, destructive migrations and chargeable resource creation require operator authorization. Synthesize IaC without live lookups and use mock providers for automated tests.
- Pin compatible dependencies and commit lockfiles. Use strict TypeScript, explicit types, short transactions, predictable errors and minimal abstractions. Never hardcode secrets, live model rates or account IDs.
- Keep the solution a modular monolith with multiple Lambda entry points. No Kubernetes, Redis, Kafka, dedicated EC2, NAT Gateway, Step Functions or separate microservices unless a measured requirement justifies a documented change.
- If an unresolved decision is needed to continue, use safe disabled/configurable defaults and record the blocker; ask the team before enabling real spending or public production access.

## 1. Product vision, platform features and scope

### 1.1 What are we building?

We are building a **business-oriented AI film asset generation platform**: a web application that brings multiple AI media-generation services into one interface for businesses creating AI films and other film-production workflows. The first version is an **AI audio asset platform**, not an AI video generator, film editor, chatbot, or model-training platform. The final product name is not decided; “AI Film Assets Platform” is the working name.

The platform acts as the application layer between customers and external AI generation providers. Instead of switching between provider dashboards, managing separate API keys, tracking multiple pricing models, or manually organizing downloads, a customer can create, estimate, generate, preview, download and manage audio assets from one workspace using a common credit balance. We operate the provider integrations and account for their actual usage costs. Customers do not need to supply provider API keys in the MVP.

**Core value proposition:** a unified audio generation workspace for film production, with service-level cost estimation before generation, credit-based access, durable asset storage and transparent usage history. This is a generation and asset-management product; the audio can be downloaded for use in the customer's own production workflow. Full timeline editing, mixing and film rendering are outside current scope.

### 1.2 Intended users and account types

| Actor | What they need to accomplish |
|---|---|
| Individual creator | Register, use a personal workspace, generate audio, track credits and download assets. |
| Film-production team / business (later team features) | Work in a team organization with shared credits, assets, voices and generation history; manage membership. |
| Organization owner (team management later) | Manage team membership and see organization usage; switch between personal and team workspaces. |
| Organization member (later) | Generate and access audio within authorized organizations, subject to role and spending limits. |
| Platform administrator | Grant credits manually, manage accounts, configure available services/pricing, inspect provider spending and resolve failures. |

Film creators and production teams are illustrative target personas consistent with the business-oriented product; no narrower customer segment or UI branding has been finalized. Public signup is a confirmed requirement; the first controlled beta is expected to involve 1–2 users. A public account does not automatically receive permission or credits to incur paid provider costs.

### 1.3 Generation services — product catalog

| Service | What the user provides | What the user receives | Provider | Release |
|---|---|---|---|---|
| Text-to-Speech (TTS) | Script/dialogue, compatible voice, optional model-supported speaking instructions | Generated speech audio, e.g. narration, voice-over or character dialogue | Gemini Developer API / Google AI Studio | First mandatory vertical slice |
| Voice Design | Textual description of a desired voice and any provider-required inputs | A reusable custom voice identity, with a preview if supported, that can be selected for compatible TTS | Gemini Developer API | Tentative initial release after TTS; feature-gated |
| Sound Effects (SFX) | Description of an effect, e.g. footsteps or a door closing; duration/options if supported | Generated sound-effect audio for use in a film scene | OpenRouter | Later; model and quality validation required |
| Background Music (BGM) | Description of mood, genre or scene; supported length/options | Generated music clip or track for background scoring | OpenRouter | Later; model validation required |

**TTS:** the primary initial feature. Users should be able to enter a script, select an enabled prebuilt voice and model, optionally provide supported delivery/style instructions, obtain a credit estimate, submit the generation, listen to the output and download it. Multi-speaker dialogue is a relevant film use case but must only be exposed where the selected model supports it and integration tests verify the request/output behavior. Languages, output formats, duration limits and controls come from the verified model catalog, not invented frontend options.

**Voice Design:** a distinct service for describing and creating a custom voice, rather than merely selecting a built-in voice. The desired user experience is create, audition if supported, save, select for speech, and delete a voice. Provider voice IDs, ownership, compatible models and expiry must be tracked. Do not promise voice cloning, permanent provider-side voice storage, or unsupported preview features. Voice Design is tentative after the TTS MVP and must not block TTS if provider testing fails.

**SFX and BGM:** future additions, not part of the initial backend implementation target. SFX serves scene-specific effects and ambience, while BGM serves musical scoring. Both should reuse the same estimator, credit system, job engine, provider abstraction, audio library and admin tooling. Do not display unsupported model controls or enable generation until exact endpoints, pricing, output rights and quality are validated.

Examples above describe intended workflows, not claims that every provider/model currently supports those options. Section 12 defines the provider validation gates.

### 1.4 User-facing features and screens

| Feature / screen | Expected behavior |
|---|---|
| Registration and login | Public email/password and Google sign-in, verification and password recovery via Cognito. |
| Dashboard / service catalog | Show available audio tools, selected organization, credit balance and recent generation activity. Disabled or future services must not submit live jobs. |
| Workspace management | Personal workspace created on first authenticated access. Team workspaces, invitations and workspace switching are deferred; retain team-ready schema. |
| TTS generation | Script editor/input, model/voice selection, supported options, estimate in credits, Generate, status and result player. |
| Voice Design | Feature-gated description input, estimate and creation flow, reusable voice library and voice audition if supported. |
| SFX and BGM pages | Later prompt-driven forms with provider-supported options and shared estimate/result workflow. |
| Generation history | Show submitted jobs, processing state, failures, estimates and final charges; recover status after reload/navigation. |
| Projects and artifact library | Explicitly create/select private projects; flat cursor-paginated library with type filters (AUDIO only). One artifact per successful TTS job, editable title, retained generation settings, MP3 playback and WAV/MP3 download. Delete assets or projects; show used/reserved/quota bytes. No default project, folders, moves or version chains. |
| Credits and usage | Display available/reserved balance, grants, generation reservations, actual charges and releases. No checkout or subscription screen in MVP. |
| Account/settings | Identity/profile and organization-related settings; membership and permissions must be enforced by backend. |
| Administration | Users, organizations, credit grants, pricing/model catalog, generation jobs/failures, provider usage/costs and operational controls; restricted platform-admin access. |

The exact visual design, branding, layout and advanced editor functionality are not confirmed. Use this as a feature inventory and behavioral specification, not a pixel-level UI mandate. The current Codex assignment is infrastructure and backend foundation; build contracts and a mock generation flow before completing the frontend.

### 1.5 Customer journey and platform behavior

1. Customer signs up or logs in using email/password or Google. The application creates or loads their personal organization. Team creation/joining is deferred.
2. Administrator grants credits to the selected organization. Zero initial credits is the proposed safe default; no payment gateway is required at this stage.
3. Customer opens their personal workspace, explicitly creates or selects an ACTIVE project and selects an enabled service, initially TTS, enters the required input and chooses supported generation options.
4. The backend calculates a service/model-specific credit estimate using versioned pricing. The UI shows the estimate and available credits before submission.
5. Customer authorizes generation; backend atomically reserves credits and storage bytes, creates a durable project-scoped job with ACCEPTED status, then attempts SQS dispatch after commit. The customer receives a job ID, not the audio immediately.
6. The generation worker calls the external AI provider asynchronously, records attempt and usage data and saves original WAV, playback MP3 and verified manifests in private S3 storage.
7. On success the backend settles the actual charge subject to the authorized reservation and returns excess credits. On terminal failure (including an eligible DLQ job), release all reserved credits and storage bytes and show an error. Unknown provider outcomes resolve by the configured deadline; platform expense is tracked separately. See Sections 8–11.
8. The customer sees the final status, previews/downloads the audio, and can return to it in the asset library until explicitly deleting it. Their organization history and credit ledger remain auditable.
9. The administrator monitors provider expenditure, failures, unsettled jobs and pricing, and performs only authorized audited operations.

Illustrative use case: a filmmaker needs dialogue for a scene. The creator opens their personal workspace, enters a line of dialogue, chooses a supported voice, views a quote in credits and generates speech. The resulting audio is available for download into the creator's external film-production workflow. The same process will later serve sound effects and musical cues. A saved custom voice may support consistent character dialogue across scenes if the verified provider capabilities permit it.

### 1.6 Business model and release boundaries

- Generation is credit-based, not an unlimited free service. Each organization's available credits are distinct from platform provider balances and actual monetary costs.
- Administrators manually grant credits for now. No customer payment integration, top-up checkout or subscriptions in MVP. Commercial pricing/credit denomination and margin remain open decisions.
- Initial implementation target: infrastructure and backend foundation, including a tested mock end-to-end generation pipeline. Next: Gemini TTS vertical slice and its frontend/admin experience. Voice Design follows a working TTS MVP and is tentative, subject to provider validation; it is not a launch blocker. SFX and BGM are later releases.
- No self-hosted models, training, image/video generation, full film editor, timeline/mixing/rendering, marketplace or unrelated AI tools in current scope. Extend the architecture to other media types later only when explicitly required.
- The platform must remain a single coherent user experience regardless of underlying providers; all enabled services share the same authentication, organizations, credits, estimation, asynchronous jobs, assets and administration.
- Provider features, data handling and commercial output rights must be validated before public production generation. Do not market unverified capabilities or claim that Sydney infrastructure guarantees provider data residency.

## 2. Decision register

| Area | Decision |
|---|---|
| Product | Business-oriented AI film audio asset generation platform; future media extensibility |
| Launch | Public registration; manual administrator credit grants gate generation; initial 1–2 users |
| Release order | TTS first; Voice Design only after TTS works and provider validation; SFX/BGM later |
| Ownership | Personal organizations only in MVP; team-ready users/organizations/memberships schema; no team UI/invites |
| Repository | One Git repo; independent `frontend/`, `backend/`, root `infra/` and `docs/` |
| Frontend | Next.js + TypeScript, Vercel (commercial Pro) |
| Backend | Express.js + TypeScript; two Lambda functions; API Gateway HTTP API |
| AWS | Sydney `ap-southeast-2`; no customer-managed VPC/NAT |
| Database | Neon PostgreSQL, preferably Sydney; Drizzle + pg + explicit transactional SQL |
| Auth | Cognito, Google OAuth preferred; public email/password supported using default sender initially; SES deferred |
| Credits | Implement full credit system; reserve estimated credits, settle actual within authorization, release excess; admin grants only |
| Storage | Private S3; original WAV + playback MP3 per TTS artifact; retained until deletion; default 5 GB decimal org quota |
| Projects | Explicit ACTIVE project required for generation; private org-owned projects, flat artifact library; no implicit project or sharing |
| Dispatch | Job row is durable dispatch intent; direct SQS send after commit; periodic repair; no separate outbox or publisher |
| Reliability | Atomic claim, simple execution lease and ownership token, durable provider attempt; no blind paid retries |
| DLQ | Terminal failure for eligible nonterminal jobs, release credits exactly once, preserve failure history; acknowledge after durable resolution; no redrive |
| Scheduled work | Same Worker Lambda handles DLQ and EventBridge maintenance; no third Lambda |
| Ambiguous provider outcomes | No automatic regeneration; refund by resolution deadline, absorb uncertain provider cost; no late recharge |
| Admin | Basic dashboard: users, grants, pricing, jobs, failures, actual/unknown spend, kill switch |
| IaC | AWS CDK v2 TypeScript |
| Current implementation | Empty repository; infrastructure and backend foundation first |

### Configurable initial defaults (recommendations, not measured settings)

Node.js 26 ARM64, Express 5, independent pnpm packages, Zod, Vitest, 1 active generation (ACCEPTED/PROCESSING) per personal org, at most 2 RECONCILING jobs per org, generation event-source maximum concurrency 2, 150-second worker timeout, 180-second lease, 15-minute maintenance scan, 30-minute initial acceptance/dispatch deadline and 15-minute ambiguous TTS reconciliation window, conservative pricing buffer and zero signup credits. Cap customer charge at authorized reservation. For MVP, do not automatically repeat an external generation call after submission, even for transient failures; user may start a fresh job. SQS may retry infrastructure failures before submission. A more nuanced safe provider retry policy can be added later if evidence justifies it.

### Open decisions / launch blockers

- Product name, domains, accounts, Cognito Google OAuth settings, Vercel seats, bootstrap admin identity.
- Credit denomination, multiplier, rounding, pricing buffer, approved monthly AI budget and verified model limits. No live generation until configured and approved.
- Exact provider endpoints/models, usage fields, rate limits, data processing/output rights, output recovery, voice quotas and expiry. Unknown provider expense is not assumed zero.
- Confirm configurable dispatch and reconciliation deadlines (30/15 minutes proposed), financial retention, privacy/deletion and backup policies before external launch.
- Team roles, invitation UX, payments, SFX/BGM, cancellation, automatic provider retry/fallback, general-purpose outbox and additional media types are later decisions, not MVP blockers.

## 3. Architecture

```mermaid
flowchart TD
  U[Browser] --> F[Next.js on Vercel]
  U <-->|OAuth code + PKCE| C[Cognito / Google]
  U -->|Access token| G[API Gateway HTTP API]
  subgraph AWS["AWS Sydney ap-southeast-2"]
    C
    G --> A[API Lambda / Express]
    A -->|After DB commit| Q[SQS Standard generation queue]
    Q -->|Generation event| W[Worker Lambda]
    Q -. exhausted delivery attempts .-> D[Generation DLQ]
    D -->|Failure event| W
    E[EventBridge Scheduler] -->|Maintenance event| W
    W -->|Repair lost dispatch only| Q
    W --> S[Private S3 audio and manifests]
    A -.->|IAM GetObject permission for local URL signing| S
    O[CloudWatch + SNS]
    K[SSM SecureString]
    A -. logs .-> O
    W -. logs and metrics .-> O
    K -. secrets .-> W
  end
  A <--> DB[(Neon PostgreSQL)]
  W <--> DB
  W <-->|TTS inference only in MVP| AI[Gemini API]
  U -->|Presigned GET of selected variant| S
  S -->|Audio bytes / range response| U
```

Vercel delivers UI; browser calls API Gateway. Cognito authenticates; Express authorizes tenant operations. PostgreSQL is authoritative for job, credits and expenses; SQS delivers at least once. S3 stores bytes. Lambda outside customer-managed VPC reaches public Neon and provider endpoints with TLS, avoiding NAT. No provider credentials in browser. Sydney does not guarantee all provider data stays in Australia.

### Two deployable functions

| Function | Trigger | Responsibility |
|---|---|---|
| `api.handler.ts` | API Gateway HTTP API v2 | Express, auth, estimates, admin, reserve/create job, direct SQS dispatch, asset access |
| `worker.handler.ts` | Main SQS, generation DLQ, EventBridge Scheduler | Route by trusted event source; generation, terminal failure settlement or small bounded maintenance scan |

Worker dispatches to `processGeneration`, `handleDeadLetter`, `runMaintenance` functions in shared modules. Distinguish SQS source by configured queue ARN, not message body; schedule uses an explicit internal event shape and restricted IAM invocation. Unknown event sources fail closed. Only generation branch may submit AI requests. DLQ and maintenance branches never initiate paid generation directly. Use batch size 1 for both queues. Keep capacity headroom for failure and scheduled paths (see §15). This is a modular monolith, not two independent codebases. Separate recovery deployment can be extracted later if concurrency or IAM separation demands it.

**Why keep a schedule?** A DLQ only receives messages that entered SQS and exhausted delivery attempts. It cannot see a job stranded between DB commit and SQS send, an expired lease whose duplicate was acknowledged, or an unknown provider result whose message was acknowledged. A small sweep is required even with terminal DLQ behavior; it runs in the same existing worker, not a separate Lambda. No separate publisher, outbox table, general orchestration framework or automatic DLQ redrive.

### 3.1 Project and artifact contract (approved 2026-12-07)

All eleven workspace decisions and seven follow-up decisions are requirements. MVP is personal organizations only, with private organization-owned projects and membership authorization; team schema stays ready but sharing, invitations and public links are deferred. Every generation must explicitly target an ACTIVE project; no implicit/default project, cross-project moves, folders, or artifact version chains. Each new generation/regeneration creates an independent artifact (a replay of the same idempotency key does not). A project is a flat, cursor-paginated artifact library with type filters; only AUDIO is implemented. Existing service/release gates still apply; future Voice Design jobs must target a project too, but reusable provider voice identities remain separate org-owned resources, not audio artifacts. No new providers or media services are enabled by this revision.

**Logical model.** `assets` is the logical artifact table; `asset_files` holds its physical variants. A completed TTS job has exactly one asset with exactly one ORIGINAL_WAV and one PLAYBACK_MP3. No partial publication, separate version chain, or extra final-prefix copy. Use immutable UUIDs, composite tenant/project/job/attempt foreign keys or equivalent DB-enforced constraints, and unique asset job_id and (asset_id, variant). Index (org_id, project_id, created_at, id), project status, job status and pending deletion. Retain a minimal tombstone after deletion for idempotency/financial history. Generate a safe default title locally (e.g. `Narration — <UTC timestamp>`), editable by an authorized user; never use raw prompt text or names in keys. Store the normalized input text, voice, model, style and supported parameters in the job while retained; do not duplicate them into manifests or filenames. API returns authorized creative details from the retained job. Use a keyed canonical request digest (HMAC with versioned server-held key) for idempotency comparisons after input erasure; retain no plaintext solely for replay. Preserve old digest verification keys for the documented idempotency retention period, or reject retired keys without rerunning generation.

**Storage and quota.** Default per-organization quota is 5 GB = 5,000,000,000 bytes (decimal), configurable by audited admin; initialize account atomically with first-login org. `storage_accounts` has nonnegative bigint quota_bytes, used_bytes, reserved_bytes. Each job has storage_reserved_bytes and storage_reservation_status (RESERVED/COMMITTED/RELEASED), initialized once on admission; use job row as the per-job reservation record, no separate reservation table. Serialize all admission, terminal settlement, quota edits, project lifecycle and accounting transitions on the org row, then project/job/storage/credit rows in a documented stable order; no network calls while locks held. Reserve a conservative hard upper bound for both outputs based on validated model/output caps (PCM bytes + WAV header and MP3 bound incl. encoder overhead); disable unbounded live models. Reject before provider submission if used + reserved + new > quota (`STORAGE_QUOTA_EXCEEDED`, 409); no credit or storage reservation leaks. Enforce actual output bounds before upload; if actual output exceeds reservation, do not publish or recharge, fail/refund and clean up. Do not allow quota decreases below used + reserved. Recheck reservation and project ACTIVE before SUBMITTING. On completion atomically convert reservation to exact total WAV+MP3 bytes, release excess, create asset + both files, settle credits and set COMPLETED. On any terminal failure release storage reservation exactly once alongside credit release; physical orphan bytes tracked separately, not user quota. Charge used bytes until all referenced files are confirmed removed, then decrement exactly once. Logical quotas do not bound transient S3 or backup spend; monitor and cap attempt output sizes, orphan backlog and actual S3 bytes. Estimates may return storage upper bound and availability but are advisory; admission is authoritative. JSON byte counts use decimal strings.

**Storage keys and output processing.** Base prefix `org/{org_id}/projects/{project_id}/jobs/{job_id}/attempts/{attempt_id}/`. Store `original.wav`, `playback.mp3`, and `manifest.json` (plus an immutable `wav-manifest.json` checkpoint if needed). Keep original native lossless PCM quality in WAV: validate actual format/sample rate/channels/bit depth, wrap PCM in WAV without resampling unless technically required and documented. MP3 playback uses 128 kbps target constant bitrate; validate actual encoder output and metadata. Original WAV is downloadable; MP3 is used for playback and may also be downloaded. Both are mandatory for a completed TTS asset. Use a pinned compatible ARM64/Amazon Linux 2023 encoder (FFmpeg or equivalent, licensing/security reviewed) within the same Worker Lambda, with bounded /tmp, memory, duration and output size; no separate transcoding service. Benchmark against the existing 150-second worker timeout/180-second lease, leaving upload/settlement margin; change numeric limits only after measurement and explicit configuration review. If validated encoding cannot fit current worker bounds, disable live model rather than silently change architecture.

**Crash-safe local encoding.** Persist WAV and immutable checkpoint with verified job/project/attempt IDs, checksum, format, bytes, duration, provider usage/cost evidence (or explicit UNKNOWN), before attempting MP3. Final manifest includes both file metadata/checksums plus attempt/usage/pricing evidence; never treat an S3 PUT as atomic with DB. Conditional immutable writes and verify existing checksums/identity; do not overwrite canonical files from stale workers. If MP3 encoding/upload fails, enter RECONCILING and use existing fixed initial 15-minute deadline (no rolling extension); recover verified WAV and run local encoding again without inference. Maintenance may perform bounded local encoding only under a fresh recovery token and deadline/lease checks; no paid generation. If WAV/MP3 or cost evidence remains unverifiable at deadline, terminal FAILED, release credits and storage, retain provider cost evidence and clean unreferenced files. Terminal DLQ policy still takes precedence for eligible jobs; respect active generation/recovery leases. Persist known expense even when local encoding fails; provider spend must not be misclassified as zero or UNKNOWN solely because encoding failed. Only finalize when both validated files and sufficient settlement evidence exist. Duplicate deliveries, recovery and stale attempts cannot publish duplicate files/artifacts or reopen a terminal job. Keep partial objects invisible; no presigned URLs before DB completion.

**Deletion.** Project status ACTIVE -> DELETION_PENDING -> DELETED (tombstone); asset same lifecycle. DELETE project under org serialization must return 409 `PROJECT_HAS_ACTIVE_JOBS` if any ACCEPTED, PROCESSING or RECONCILING job exists (including live recovery). Do not cancel queued jobs or hide a project when deletion is blocked. Otherwise atomically mark project pending, block new generations and signed URLs for entire project; maintenance marks/cleans children in bounded batches, including both variants, all terminal attempt files/manifests/checkpoints and unreferenced objects after fencing/grace. Asset delete marks pending and revokes new URLs immediately; existing presigned URLs may work until expiry or object deletion. Delete idempotently, verify all required object versions are gone if versioning enabled, then atomically release used bytes once, erase normalized creative inputs/parameters, title and other creative metadata including text in any retained operational payloads, tombstone rows and complete project only after all children/objects are resolved. For project deletion erase inputs of failed jobs too; for failed standalone generations retain input only according to explicit privacy retention policy. Preserve minimal job IDs, org/project tombstones, keyed request digest, model/service identifiers needed for financial audit, pricing/usage, ledger and cost records; never erase financial evidence. Backups/provider-side retention may have separate documented expiration; do not promise instant erasure from backups or external provider. No stale worker may republish or restore deleted data; late uploads are orphan cleanup only, with finalization fenced and terminal-job scans repeated safely. Alert on deletion backlog; do not release quota early when deletion fails. No trash or recovery UI.

**API conventions.** Keep explicit `/v1/orgs/:orgId` prefix. Project-scoped estimates/jobs/assets use `/projects/:projectId` under that prefix, with authorization on membership, org/project association, project ACTIVE and asset state. Org-wide read-only job history can remain; no org-only generation submission. `GET /projects`, `POST /projects`, `GET/PATCH/DELETE /projects/:projectId`, `GET /projects/:projectId/assets`, `GET/PATCH/DELETE /projects/:projectId/assets/:assetId`, `GET /projects/:projectId/assets/:assetId/url?variant=ORIGINAL_WAV|PLAYBACK_MP3`, `GET /projects/:projectId/jobs`, `GET /storage`, and audited admin quota update. Use bounded validation, pagination and idempotent deletes; PATCH permits title/name edits only, not ownership/project movement. Project deletion returns 202 only once durably accepted; replay of pending/deleted requests is safe. Replays of original jobs with same key/hash may return minimal tombstone after deletion (no new work or creative data); project/org authorization remains mandatory. Never issue a new URL for a pending/deleted project or asset; sign selected file only. UI project library shows one card per artifact with editable title, generation settings, status, duration, WAV download and MP3 player, org used/reserved/quota bytes and clear quota/deletion errors. No automatic default project.

## 4. Technology stack

| Layer | Choice |
|---|---|
| Language/runtime | Strict TypeScript, Node.js 26 LTS; Lambda ARM64 / Amazon Linux 2023 |
| Frontend | Next.js App Router, React, Tailwind CSS, shadcn/ui, TanStack Query, React Hook Form, Zod |
| Auth frontend | `aws-amplify/auth` or Amplify Auth; Cognito managed login with authorization code + PKCE |
| Audio processing | Pinned ARM64 / Amazon Linux 2023 FFmpeg or equivalent; native lossless WAV and validated 128 kbps CBR-target MP3; bounded local processing in Worker Lambda |
| Audio UI | HTML Audio; `wavesurfer.js` if useful; native downloads; Recharts optional |
| Backend | Express 5, `@codegenie/serverless-express`, CORS, Helmet, Zod |
| Contracts | OpenAPI 3.1, `@asteasolutions/zod-to-openapi`, `openapi-typescript`, `openapi-fetch`; Scalar optional |
| SQL | Neon pooled TLS endpoint, `pg`, `drizzle-orm`, `drizzle-kit`; explicit SQL for financial/claim operations |
| Providers | `@google/genai`; OpenRouter REST via native fetch; provider adapters with typed capabilities |
| AWS | SDK v3 S3, SQS, SSM, SNS; S3 presigner; CDK v2; esbuild |
| Observability | Lambda Powertools logger/metrics/parameters, CloudWatch, SNS, AWS Budgets |
| Tests | Vitest, Supertest, Testcontainers PostgreSQL, aws-sdk-client-mock, MSW or fetch mocks, fast-check optional, minimal Playwright smoke tests; k6 later |
| Dev/CI | pnpm, tsx, ESLint, Prettier, GitHub Actions + AWS OIDC, Docker Compose PostgreSQL |

Use browser-side API calls for dashboard data; Vercel may support SSR, but keep authoritative logic on AWS. Do not proxy large audio through Vercel or Lambda HTTP endpoints. No requirement to statically export Next.js now that Vercel is selected. Install optional dependencies only when their feature is implemented.

## 5. Repository layout

One `.git` at root. Independent `package.json` and `pnpm-lock.yaml` in frontend, backend and infra. No workspace manager initially. API contract is shared under `docs/`; generate frontend client/types rather than importing backend internals. Add pnpm workspaces later only if useful.

```text
film-assets-platform/
├── frontend/
│   ├── src/
│   │   ├── app/
│   │   │   ├── (auth)/{login,signup,forgot-password}/
│   │   │   ├── (dashboard)/{dashboard,projects,text-to-speech,history,credits,settings}/
│   │   │   ├── (admin)/admin/
│   │   │   ├── layout.tsx
│   │   │   └── globals.css
│   │   ├── components/{ui,layout,audio,common}/
│   │   ├── features/{auth,organizations,projects,tts,jobs,assets,storage,credits,admin}/
│   │   ├── api/{client.ts,generated/}
│   │   ├── hooks/
│   │   ├── audio/             # WAV validation and bounded MP3 encoding
│   │   ├── providers/
│   │   ├── config/
│   │   └── lib/
│   ├── public/
│   ├── tests/{unit,e2e}/
│   ├── .env.example
│   ├── next.config.ts
│   ├── tsconfig.json
│   ├── package.json
│   └── pnpm-lock.yaml
├── backend/
│   ├── src/
│   │   ├── app.ts                  # Express setup, no listen()
│   │   ├── server.ts               # Local-only listen()
│   │   ├── handlers/
│   │   │   ├── api.handler.ts
│   │   │   └── worker.handler.ts  # generation / DLQ / scheduled scan
│   │   ├── modules/
│   │   │   ├── auth/
│   │   │   ├── organizations/
│   │   │   ├── projects/
│   │   │   ├── storage/
│   │   │   ├── jobs/
│   │   │   ├── credits/
│   │   │   ├── pricing/
│   │   │   ├── assets/
│   │   │   └── admin/
│   │   ├── audio/             # WAV validation and bounded MP3 encoding
│   │   ├── providers/
│   │   │   ├── provider.interface.ts
│   │   │   ├── provider.registry.ts
│   │   │   └── gemini/{gemini.client.ts,tts.adapter.ts}  # later add other adapters
│   │   ├── database/{client.ts,transaction.ts,schema/}
│   │   ├── integrations/aws/{s3.ts,sqs.ts,ssm.ts,sns.ts}
│   │   ├── middleware/{auth.ts,authorization.ts,validation.ts,rate-limit.ts,error.ts,request-id.ts}
│   │   ├── routes/index.ts
│   │   ├── common/{errors,types,utils,logger.ts}
│   │   └── config/{env.ts,aws.ts,providers.ts}
│   ├── migrations/
│   ├── scripts/{seed.ts,test-providers.ts,generate-openapi.ts}
│   ├── tests/{unit,integration,concurrency,failure-recovery}/
│   ├── .env.example
│   ├── drizzle.config.ts
│   ├── tsconfig.json
│   ├── vitest.config.ts
│   ├── package.json
│   └── pnpm-lock.yaml
├── infra/
│   ├── bin/app.ts
│   ├── stacks/{auth,storage,queue,compute,monitoring}.stack.ts
│   ├── constructs/
│   ├── test/
│   ├── cdk.json
│   ├── tsconfig.json
│   ├── package.json
│   └── pnpm-lock.yaml
├── docs/{openapi.yaml,architecture.md,decisions.md,job-lifecycle.md,credit-system.md,recovery-runbook.md,provider-spikes.md}
├── .github/workflows/{frontend-ci,frontend-deploy,backend-ci,backend-deploy}.yml
├── docker-compose.yml
├── .gitignore
├── .editorconfig
├── README.md
└── PROJECT_CONTEXT.md
```

This is the target layout, not a mandate to create empty placeholder files. Feature modules typically contain `*.routes.ts`, `*.controller.ts`, `*.service.ts`, `*.repository.ts`, `*.schema.ts`, `*.types.ts` where needed. Credits contain reservation, settlement, ledger, budget and basic audit logic; jobs contain dispatch, state machine, attempts, DLQ and maintenance logic; pricing contains estimator; assets contain storage/deletion. Add voices and OpenRouter adapters only in later phases. Controllers stay thin; services are reusable by non-HTTP handlers. Avoid circular imports; pass the same transaction handle into repositories participating in an atomic operation.

## 6. Authentication, organizations and authorization

1. Public signup via Cognito email/password or federated Google sign-in. Enable email verification, password reset and appropriate abuse controls. Register exact HTTPS redirect/logout URLs and localhost development URLs; public app client has no secret. Google client secret belongs in Cognito setup, never frontend.
2. Use authorization-code flow with PKCE and access tokens. API Gateway JWT authorizer validates issuer, audience/client ID, expiration and configured scopes; enforce `token_use=access` and appropriate authorization in application code. For local Express use `aws-jwt-verify`; in Lambda use trusted event claims, not client-supplied headers. Verify adapter claim propagation in integration tests.
3. On first authenticated API access, transactionally create the application user and exactly one personal organization, owner membership, zero-balance credit account and storage account (5,000,000,000 byte quota); no default project. Use unique `(issuer, sub)` identity and unique personal-org owner constraints to handle concurrent first login. Do not merge Google and password accounts by email alone; define secure linking later.
4. Every organization-scoped API requires a membership check and appropriate role. Proposed roles: owner, member; platform administrator is separate from organization roles. MVP exposes only the personal organization; do not implement team creation, invitations or membership mutation endpoints. Preserve membership schema for future team support. Do not trust `org_id`, `user_id`, price or role from request body without authorization.
5. Admin identity is established via controlled bootstrap and protected server-side role checks; no public admin signup or self-escalation. Keep admin grants, pricing changes, job resolutions and account suspension in an append-only audit trail. Require strong admin authentication/MFA before public launch.

### Email delivery (MVP decision)

Google OAuth is the preferred sign-in/signup path. Keep email/password supported for the small beta; use Cognito default email configuration (50 messages/day per AWS account using the default feature, shared by verification, resends and password recovery). Google federation ordinarily does not require a Cognito signup verification email when Google supplies a verified email claim; do not send a redundant verification email. This does not increase the default sender quota or exempt other Cognito email flows. Never skip required verification or disable password recovery to avoid the cap. Handle quota errors with a clear message, cooldown/backoff, and Google sign-in guidance where appropriate; do not link accounts by email automatically. Monitor demand and abuse; defer Amazon SES provisioning, domain verification and production-access request until email demand/reliability warrants it. Before expanding public email/password signup, review capacity and either configure SES or explicitly limit/temporarily disable new email/password registrations while preserving recovery for existing users. No custom email Lambda. Google OAuth configuration and actual account email usage remain to be tested.

## 7. PostgreSQL data model

Use UUIDs, UTC `timestamptz`, explicit units, migrations and constraints. Bytes remain in S3. Create only MVP tables; add voices later.

| Table | Minimum fields / constraints |
|---|---|
| `users` | id, issuer, auth_sub, email, status, created_at; unique issuer+sub |
| `organizations` | id, kind PERSONAL/TEAM, name, personal_owner_id (unique for personal), status; only PERSONAL created in MVP |
| `memberships` | org_id, user_id, role, status; unique pair; owner only initially |
| `platform_admins` | user_id, status; controlled bootstrap |
| `credit_accounts` | org_id PK, available BIGINT, reserved BIGINT, nonnegative |
| `credit_reservations` | id, org_id, job_id unique, authorized_amount, settled_amount, RESERVED/SETTLED/RELEASED |
| `credit_ledger` | id, org_id, reservation_id nullable, kind GRANT/RESERVE/SETTLE/RELEASE/ADJUST, available_delta, reserved_delta, unique operation_key, actor, reason, timestamp; append-only |
| `projects` | id, org_id, name, status ACTIVE/DELETION_PENDING/DELETED, timestamps; tenant-scoped UUID, tombstone |
| `storage_accounts` | org_id PK, quota_bytes BIGINT default 5000000000, used_bytes, reserved_bytes nonnegative; used + reserved <= quota |
| `jobs` | id, org_id, project_id, requested_by, service, media_type, model, normalized_input (erasable), request_digest (HMAC), digest_key_version, idempotency_key, storage_reserved_bytes, storage_reservation_status RESERVED/COMMITTED/RELEASED, pricing_version/snapshot, estimate, max_authorized_credits, status, current_attempt_id, execution_token, lease_expires_at, last_dispatch_at, dispatch_deadline, resolution_deadline (nullable until reconciliation), safe_error_code, timestamps |
| `job_attempts` | id, org_id, project_id, job_id, provider, model, phase, provider_request_id nullable, result/manifest key, usage JSON, estimated/actual micro-USD, cost status, exposure amount, budget period, failure reason, timestamps |
| `assets` | id, org_id, project_id, job_id unique, attempt_id, media_type AUDIO, editable title, duration_ms, total_bytes, status ACTIVE/DELETION_PENDING/DELETED, timestamps; minimal tombstone |
| `asset_files` | id, org_id, project_id, asset_id, variant ORIGINAL_WAV/PLAYBACK_MP3, s3_key unique, mime_type, bytes, checksum, format metadata, deletion confirmation; unique (asset_id, variant) |
| `pricing_rules` | immutable version, service/model, meter/unit, unit_price_micro_usd, fees, credit conversion policy, effective date |
| `platform_budgets` | UTC month PK, limit_micro_usd, committed_micro_usd, reserved_micro_usd; nonnegative |
| `provider_controls` | provider PK, enabled, paused_reason, paused_at, updated_by; default disabled until approved, audited updates |
| `admin_audit` | actor, action, target, reason, correlation ID, timestamp, redacted details; append-only |

Later: `voices` for verified Voice Design; invitation table, generalized outbox, dedicated usage accounting and rate-limit tables only when justified. Asset deletion state lives on asset row, not a separate task table. Provider expense evidence and adjustments belong on attempts plus append-only audit records; preserve original cost evidence. Add purpose-built expense ledger later if required.

Unique `(org_id, requested_by, idempotency_key)` for jobs; changed canonical payload with same key conflicts. Keyed digest includes project identity; verify using recorded key version, including after input erasure. Matching replay cannot create a new job/artifact. See §3.1. Use composite foreign keys/equivalent checks for tenant consistency. Enforce one active job per org via partial unique index covering ACCEPTED and PROCESSING only. Serialize admission and transitions affecting these counts using the same org-row lock; reject new jobs if two RECONCILING jobs are already open (configurable). A reconciler never changes an ambiguous job back to ACCEPTED. Unknown expense on terminal jobs remains in the platform budget, not the active-job count. Enforce unique reservation and one terminal settlement via row lock/conditional state transition and operation keys. Restrict ledger updates/deletes with DB privileges. Use bigint/decimal strings for JSON financial integers. Index job status/dispatch/lease/deadline, project status, asset pending deletion and (org_id, project_id, created_at, id). Enforce composite tenant/project/job/attempt relationships; lock org first, then project, job, storage account, credit account and related rows in a documented stable order, with consistent provider/budget locking across paths. RLS is deferred for the controlled MVP; repository queries must enforce authorized org and cross-tenant tests. Public registration requires cross-tenant security tests before launch even with personal-only accounts; if centralized scoped repositories cannot consistently enforce isolation, implement RLS before public launch. Revisit RLS before broader business/team expansion. Pooled endpoint for runtime; direct for migrations. Never hold transaction locks across network calls.

## 8. Credit accounting and pricing

Credits are integer customer units; provider expense is integer micro-USD. New users get zero credits. Admin grant must be positive, authorized, idempotent and audited. No payments/subscriptions.

### Estimation and reservation

Use immutable pricing versions and exact integer/rational arithmetic, including model input/output usage, provider fees and configured buffer. Example (not production rates):

```
estimated_direct_cost = sum(ceil(usage_units * unit_price / unit_denominator)) + provider_fee
estimated_credits = ceil(estimated_direct_cost * multiplier / micro_usd_per_credit)
reservation = policy_defined_upper_estimate
```

Estimate endpoint returns expected and maximum credits. No stored/signed quote subsystem. Client submits `max_authorized_credits`; backend recalculates from active pricing, rejects with fresh estimate if required reservation exceeds authorization, and snapshots pricing/inputs on accepted job. No provider inference in estimates. Reject missing pricing or caps.

In one transaction, serialize duplicate idempotency requests and org active-job admission, verify project ACTIVE, reserve storage upper bound and credits, create job and reservations, update balances, and append ledger. Example balance operation:

```sql
UPDATE credit_accounts
SET available = available - $2, reserved = reserved + $2
WHERE org_id = $1 AND available >= $2
RETURNING available, reserved;
```

Validate positive amount, consistent lock order, same transaction handle across repositories. No returned row means insufficient credits. Same request key/hash returns same job; changed hash returns 409. Reserve and create before external generation; settle in a separate atomic transaction later.

### Settlement and failure

100 available -> reserve 10 -> 90 available / 10 reserved -> actual successful charge 8 -> 92 available / 0 reserved / 8 spent. Successful charge cannot exceed authorization/reservation; platform absorbs overage. Eligible terminal failure (including DLQ) -> 100 available / 0 reserved. Release credit and storage reservations exactly once in same transaction as FAILED status, failure audit and ledger entry. Use conditional reservation transition and unique operation keys. No duplicate charge/refund, no reopening terminal job. Regeneration requires a new request and reservation. Existing output with unknown actual cost: reconcile until deadline; if still unresolved close FAILED and release credits rather than charge unverified cost; quarantine/delete orphan output after safe grace period. Unknown costs are not zero.

### Simple platform budget

One monthly global budget row, not per-provider buckets. Before submission, in transaction with durable SUBMITTING phase, atomically reserve conservative cost exposure for attempt: require committed + reserved + new exposure <= approved limit. Store budget month and exposure on attempt. On confirmed cost move reservation to committed actual; on proven non-billable outcome release; unknown retains conservative exposure until reviewed, even after customer release. Preserve original month across month boundary; include unresolved prior-month exposures in new-spend guard (or conservatively pause live generation until reviewed). Actual overage may exceed configured cap; record, pause generation and alert. Budget is a backend admission guard, not a guarantee against external costs. Limit worker concurrency to 2, ACCEPTED/PROCESSING jobs per org to 1 and bound RECONCILING jobs to 2, bound text/output, API throttle, admin kill switch. Validate provider quotas before live use; if these controls cannot enforce provider RPM/token caps, implement minimal shared limiter or lower rate before enabling. No complex quota subsystem until measured need.

## 9. API contract and user workflow

Maintain `docs/openapi.yaml` as the versioned interface. All routes below are proposed v1 routes; use consistent JSON envelopes, cursor pagination, request IDs and sanitized errors. Protect everything except explicit health/public catalog endpoints. For organization resources use `/v1/orgs/:orgId/...` so tenant selection is explicit.

| Method and route | Purpose |
|---|---|
| GET `/health` | Process liveness; no secrets or DB dependency |
| GET `/v1/me` | Bootstrap/read profile and memberships |
| GET `/v1/orgs` | List own personal organization |
| GET `/v1/catalog` | Enabled services/models, voices and constraints |
| GET/POST `/v1/orgs/:orgId/projects` | Paginated project list / create explicitly |
| GET/PATCH/DELETE `/v1/orgs/:orgId/projects/:projectId` | Project details / name edit / durable delete |
| POST `/v1/orgs/:orgId/projects/:projectId/estimates` | Credits and advisory storage upper bound; no quote ID |
| POST `/v1/orgs/:orgId/projects/:projectId/jobs` | Idempotent submission; 202 with durable job ID |
| GET `/v1/orgs/:orgId/projects/:projectId/jobs` | Paginated project job history |
| GET `/v1/orgs/:orgId/projects/:projectId/jobs/:jobId` | Job status and settlement; proposed polling route |
| GET `/v1/orgs/:orgId/jobs` | Org-wide read-only paginated history |
| GET `/v1/orgs/:orgId/projects/:projectId/assets` | Cursor-paginated artifact library; media type filter |
| GET/PATCH/DELETE `/v1/orgs/:orgId/projects/:projectId/assets/:assetId` | Authorized artifact details / title edit / durable deletion |
| GET `/v1/orgs/:orgId/projects/:projectId/assets/:assetId/url?variant=ORIGINAL_WAV` | Sign WAV or PLAYBACK_MP3 only after project and asset authorization |
| GET `/v1/orgs/:orgId/storage` | Quota, used and reserved bytes as decimal strings |
| PATCH `/v1/admin/orgs/:orgId/storage/quota` | Proposed audited quota-update route; reject below used + reserved |
| GET `/v1/orgs/:orgId/credits/balance` | Available and reserved credits |
| GET `/v1/orgs/:orgId/credits/ledger` | Financial history |
| GET `/v1/orgs/:orgId/voices` | List org-owned voice identities (feature-gated); creation via project-scoped jobs |
| DELETE `/v1/orgs/:orgId/voices/:voiceId` | Revoke custom voice; reconcile provider deletion |
| GET `/v1/admin/{users,orgs,jobs,usage,pricing,failures}` | Paginated admin views, separately authorized |
| POST `/v1/admin/orgs/:orgId/credits/grants` | Audited idempotent grant |
| POST `/v1/admin/pricing` | Create immutable pricing version |
| POST `/v1/admin/jobs/:jobId/resolve` | Controlled reconciliation; never direct status/refund override |
| POST `/v1/admin/providers/:provider/control` | Pause/resume provider; enforce budgets |

Use `Authorization: Bearer <access_token>` and `Idempotency-Key` for mutation operations that create jobs/grants or perform financial actions. Consistent error shape: `{ "error": { "code": "INSUFFICIENT_CREDITS", "message": "...", "request_id": "..." } }`. Use HTTP 400/422 invalid inputs, 401 unauthenticated, 403 forbidden, 404 inaccessible resource, 409 conflicting idempotency/quote/state, 429 rate limit, 503 temporary service unavailability. Avoid exposing provider credentials, raw errors or other tenant existence.

Example TTS submission (model and numbers are examples, not live config):

```json
{
  "service": "tts",
  "model": "configured-gemini-tts-model",
  "input": { "text": "Welcome to the film.", "voice_id": "catalog-voice-id", "style": "calm" },
  "max_authorized_credits": "10"
}
```

```json
{
  "job_id": "job-example",
  "status": "ACCEPTED",
  "settlement_status": "RESERVED",
  "reserved_credits": "10"
}
```

No signed/stored quote. Return `estimated_credits` and `maximum_credits` as decimal strings; recalculation at submission uses `max_authorized_credits`. Canonical keyed request digest excludes transport-only metadata but covers org, project, service, model, normalized input and authorization terms. Store HMAC key version; see §3.1 for replay after erasure. Return 409 STORAGE_QUOTA_EXCEEDED or PROJECT_HAS_ACTIVE_JOBS as applicable. All byte quantities are decimal strings. New generation requires ACTIVE project; matching authorized replay may return minimal tombstone without work. Enforce request size limits and model constraints; don't treat an input TTS duration hint as a provider guarantee. Team/invite/cancellation endpoints deferred. Frontend displays FAILED and confirms released credits only after durable settlement; never infer a refund from HTTP/queue errors. Frontend polls every 2–3 seconds while visible/active, backs off on errors/long-running jobs, stops at terminal status, and resumes safely after navigation. No WebSocket needed initially.

## 10. Durable generation pipeline

```mermaid
sequenceDiagram
  participant U as Browser
  participant A as Express API
  participant DB as PostgreSQL
  participant Q as SQS
  participant W as Worker Lambda
  participant AI as Gemini
  participant S as S3
  U->>A: POST project job + token + idempotency key + max credits
  A->>DB: Transaction: check project; reserve credits + storage, create job, ledger
  DB-->>A: Commit
  A->>Q: Best-effort bounded send job ID
  A-->>U: 202 Accepted even if send fails after commit
  Q->>W: At-least-once delivery
  W->>DB: Atomic claim + PREPARED attempt + lease
  W->>DB: Reserve spend and record SUBMITTING
  W->>AI: Submit once
  AI-->>W: Output / usage
  W->>S: Persist WAV + checkpoint; encode MP3; persist MP3 + final manifest
  W->>DB: Transaction: asset + both files, quota, expense, credits, COMPLETED
  W-->>Q: Success; AWS removes message
  U->>A: Poll and request asset URL
  A-->>U: Authorized presigned URL
  U->>S: Playback/download
```

### 10.1 Durable acceptance and direct dispatch

Validate membership, org/project association, model, input, max authorized credits, active/reconciling job limits and account status. Require ACTIVE project for new jobs; reserve conservative storage upper bound in admission under org lock; return 409 STORAGE_QUOTA_EXCEEDED if unavailable. Check existing idempotency record first (after authorization); return the original committed job on a matching replay even during provider pause. For a new request, check persistent provider control before reserving credits; disabled provider returns 503 without a new job or reservation. Set dispatch_deadline at acceptance (30 minutes initially). Commit job + credit/storage reservations + ledger first; job itself is durable dispatch intent. API awaits a bounded SQS send after commit; if fails or times out return 202 for committed job and let maintenance recover. Never return an error solely because send failed after known commit; client retry uses same idempotency key if DB commit/response uncertain. Message `{ "schema_version": 1, "job_id": "uuid" }`; no audio, prompts or secrets. Record last dispatch attempt timestamp with conditional update/cooldown (timestamp is not proof of delivery). Maintenance can resend old ACCEPTED jobs even if previous send succeeded. Duplicates expected. A job is claimable immediately after DB commit; do not require a QUEUED flag. No dedicated outbox, publish leases or publisher Lambda. No dispatch versions because a terminal job is never reopened, and MVP has no automatic new paid generation after submission.

### 10.2 Atomic claim and minimal fencing

In one transaction, lock/conditionally update eligible ACCEPTED job, assign a fresh execution token and expiry, insert PREPARED provider attempt and set current_attempt_id. Only the claimant may execute. All owner-sensitive state transitions, including SUBMITTING and finalization, check job status, current execution token/attempt and unexpired lease; verify affected row count. Recovery acquires a new execution token, even when retaining the same provider attempt. Never reuse a provider attempt ID as a new recovery owner's token. Example:

```sql
UPDATE jobs SET status = 'PROCESSING', execution_token = $2,
  lease_expires_at = NOW() + INTERVAL '180 seconds'
WHERE id = $1 AND status = 'ACCEPTED' AND dispatch_deadline > NOW()
RETURNING id;
```

Insert attempt and current_attempt_id in same transaction. Terminal and actively leased duplicate deliveries may be acknowledged; scheduled sweep handles expired jobs. Expired PREPARED can return to ACCEPTED only before dispatch_deadline, with provider enabled, after fencing old owner and confirming no submission; old worker cannot transition to SUBMITTING. Expired SUBMITTING is unknown, never permission to repeat a paid call. Lease must exceed worker lifetime with margin; provider timeout must leave persistence time. No DB lock across inference. No distributed lock framework.

### 10.3 Provider execution and output

In one short transaction check current ownership, deadline, project ACTIVE, storage reservation, provider enabled and budget; reserve spend and commit SUBMITTING before calling provider. Disable SDK auto-retry/fallback for paid requests where possible; verify SDK behavior. Record provider identifiers/usage immediately when available. A crash after SUBMITTING but before call is conservatively ambiguous. Never repeat paid call automatically in MVP. A confirmed provider rejection fails the job and releases customer credits; a timeout/ambiguous response records UNKNOWN and RECONCILING with resolution_deadline = transition time + configurable 15 minutes for TTS. If no recoverable result is conclusively established and ownership safely resolved, fail/refund immediately instead of waiting. On expired SUBMITTING use the lease expiry as the ambiguity start time, not a fresh rolling deadline. Repeated scans never extend this deadline. Retry only infrastructure operations that cannot duplicate a paid request; a new customer submission is a new job.

Follow §3.1 for the canonical output pipeline. Validate PCM and WAV bounds; persist `original.wav` and an immutable WAV checkpoint containing verified identity, format, checksum and cost evidence before MP3 encoding. Encode local `playback.mp3` at 128 kbps target CBR, validate both files and their combined bounds, then persist the MP3 and final `manifest.json` under the same attempt prefix. Conditional immutable writes; no extra copy. Persist known provider expense even if local encoding fails. Use a new recovery token for bounded local encoding retries without inference; retain the original fixed reconciliation deadline. If files or settlement evidence cannot be verified by deadline, fail and release both reservations. Terminal DLQ policy takes precedence for eligible jobs. Finalize under org serialization with current ownership and ACTIVE project checks, unique logical asset and exactly two file rows, actual storage accounting, provider expense, credit settlement and COMPLETED in one transaction. No partial publication. A stale worker cannot publish or alter customer settlement; controlled reconciliation records late expense. Acknowledge queue only after durable disposition; throw on infrastructure failure before durable disposition.

## 11. State machine, DLQ and minimal maintenance

```mermaid
stateDiagram-v2
  [*] --> ACCEPTED
  ACCEPTED --> PROCESSING: atomic claim
  PROCESSING --> ACCEPTED: expired PREPARED only, fenced
  PROCESSING --> COMPLETED: output and settlement committed
  PROCESSING --> RECONCILING: ambiguous submission or persistence
  RECONCILING --> COMPLETED: durable verified result and settlement
  ACCEPTED --> FAILED: eligible DLQ or deadline
  PROCESSING --> FAILED: confirmed failure or eligible DLQ/deadline
  RECONCILING --> FAILED: eligible DLQ or resolution deadline
  FAILED --> [*]
  COMPLETED --> [*]
```

Job states: ACCEPTED, PROCESSING, RECONCILING, COMPLETED, FAILED. Attempt phases: PREPARED, SUBMITTING, SUCCEEDED, REJECTED, UNKNOWN; add async provider states only when a future adapter requires them. Credit settlement: RESERVED -> SETTLED or RELEASED once. Storage reservation: RESERVED -> COMMITTED or RELEASED once; used bytes released only after confirmed deletion. Expense accounting independent. No automatic provider retries, cancellation, RETRY_WAIT/RETRY_READY or dispatch versions in MVP. Queue redelivery is transport retry, not authorization to repeat inference.

### DLQ: fail, release, acknowledge

Main queue redrive policy moves exhausted messages to DLQ. Attach a second SQS event source mapping to the same worker. Route by trusted queue ARN. No DLQ redrive, no AI calls in DLQ branch. Process one message at a time:

1. Validate envelope, lock referenced job. Missing/malformed message: log sanitized correlation and alert; persist failure diagnostic where possible, then acknowledge only after documented disposition; no credit action without a valid job.
2. COMPLETED or FAILED: stale/duplicate; acknowledge without changing settlement.
3. Active unexpired PROCESSING or RECONCILING recovery lease: do not fail a live execution because a duplicate message reached DLQ. Acknowledge after durable audit/diagnostic; active worker or scheduled sweep owns eventual resolution. Never revoke an active worker merely due to duplicate delivery.
4. Otherwise (ACCEPTED, expired PROCESSING, RECONCILING with no active owner): atomically fence execution, mark FAILED, release credit and storage reservations exactly once, record safe error `GENERATION_FAILED` / internal reason `DLQ_EXHAUSTED`, preserve attempt expense (UNKNOWN if potentially submitted), and commit. Even if output exists, MVP terminal DLQ policy closes the eligible job without reopening; orphan cleanup later. This is an explicit customer-protective choice that may sacrifice recoverable output.
5. Return successful Lambda result only after durable commit/no-op disposition. AWS event source mapping removes message; do not manually purge/delete before refund commit. DB failure -> throw, so message is retried. Alert on the first DLQ visible message and emit low-cardinality JobDeadLettered metric for every observed DLQ delivery (duplicates acceptable for alerting), including stale messages; persist failure disposition. Alarm on JobDeadLettered >= 1 and DLQ handler errors because promptly drained DLQ may stay at zero visible messages. Do not attach DLQ back to main queue.

User sees FAILED and e.g. "Generation failed. Your reserved credits have been returned. Try again." Only show refund amount after DB confirms RELEASED. Keep job/ledger/attempt history; remove SQS message, not database record. If original paid provider call later reports cost, record platform loss without recharging user.

### Minimal maintenance in same Worker Lambda

EventBridge every 15 minutes invokes `runMaintenance` (bounded indexed scan, no inference). Necessary even with DLQ, because messages can never have been enqueued, expire, or be acknowledged while job remains uncertain. Use conditional updates/locks and safe overlap; no network call while holding DB locks. Initial behavior:

- Old ACCEPTED jobs: resend job ID with dispatch cooldown until dispatch_deadline, only when provider enabled and generation consumption not operationally paused. Paused provider jobs that have not submitted a paid call may be failed/refunded immediately; if operator deliberately pauses consumption for deployment recovery, do not redispatch, and close expired accepted jobs. No resend terminal jobs. Conditional update of last_dispatch_at; if send/recording fails, next scan retries. No general-purpose outbox.
- Expired PROCESSING: fence old owner; PREPARED -> ACCEPTED if safe, SUBMITTING/UNKNOWN -> RECONCILING; recover existing verified S3 result where possible without inference. Record expense exposure. Reconciliation claims have their own token/lease.
- RECONCILING: use durable output/usage or documented non-generating provider lookup if available; do not resubmit. At resolution_deadline (15 minutes initially for ambiguous TTS), close FAILED/release if unresolved, retain uncertain spend. With 15-minute scans, healthy-system resolution can take approximately 15–30 minutes after ambiguity starts; not an SLA. Close overdue ACCEPTED jobs at dispatch_deadline; expired PREPARED jobs past dispatch_deadline fail/refund, while expired submitted attempts use ambiguity policy. Never silently release a still-live lease. Provider deadlines and leases must be bounded; alert if deadline missed. Late result cannot reopen/refund/charge twice.
- RECONCILING with verified WAV checkpoint: bounded local MP3 re-encoding/upload under fresh token before original deadline; no inference. Finalize only with both variants and sufficient settlement evidence.
- Project/asset DELETION_PENDING: bounded child and object cleanup per §3.1 and §13, retry idempotently; release used bytes only after confirmed removals; erase creative inputs and retain financial tombstones. Clean unreferenced terminal attempt objects after fencing/grace; never delete retained finalized assets.
- Basic financial invariant check (e.g. daily inside scheduled branch): compare balances, ledger, credit/storage reservations and actual retained file totals, flag unknown expenses and deletion/orphan backlog. Alert mismatches; no silent repairs. Emit successful maintenance heartbeat, detect missing runs and failed schedule/invocations. Scheduler delivery success is not proof handler succeeded.

Known provider rejection, invalid input or credential failure should be closed/refunded directly if DB is available; don't force such jobs through five queue retries. Invalid credentials pause provider persistently and alert (see operational policy below). Ambiguous failures not reaching DLQ wait only until resolution deadline. Scheduled sweep is a backstop, not normal dispatch latency. If same-function capacity/IAM/failure isolation becomes a problem, split maintenance into another Lambda later; not part of MVP.

### Systemic failures and operational pause

- Store one persistent provider_controls row per enabled provider. API admission and worker's pre-SUBMITTING transaction must check it; serialize the pause and submission authorization on the same row. A pause does not cancel already authorized/in-flight requests. Check the global live-generation guard as well. Admin pause/resume is audited; resume only after credential/config checks and an authorized smoke test.
- Invalid credentials or confirmed provider-wide quota exhaustion: pause provider, alert immediately, reject new submissions with 503 before reservation, and fail/refund queued jobs that have not submitted paid requests when processed. Maintenance respects the pause, never redispatches such jobs, and resolves their reservations. A single transient 429 is not necessarily provider-wide exhaustion; fail/refund the individual job per MVP policy. Classify unknown billing conservatively, even if the customer is refunded.
- Broken deployment or widespread infrastructure errors: alert on first unexpected worker error; operator disables main SQS event-source mapping, pauses admission/redispatch where possible, rolls back worker and verifies DB compatibility before resuming. If shared worker code itself is broken, disable DLQ mapping and scheduled invocations as needed to avoid destructive processing; restore them promptly after rollback. Disabling a mapping does not stop already-running invocations. Do not purge/redrive queues or bulk-refund based only on an alarm. Five receives and 900-second visibility are not a guaranteed 75-minute recovery window. Document mapping IDs, CLI/console pause/resume, rollback and verification; no extra Lambda or automated circuit breaker required.

## 12. AI provider integrations

Do not implement later providers until TTS is stable. Define a provider-agnostic interface with typed service input, metadata, error classification and capability flags. Suggested shape:

```ts
interface ProviderAdapter<Input> {
  capabilities: {
    idempotency: boolean;
    statusLookup: boolean;
    outputRecovery: boolean;
    usageLookup: boolean;
  };
  estimate(input: Input, pricing: PricingSnapshot): Promise<CostEstimate>;
  submit(input: Input, context: AttemptContext): Promise<ProviderResult>;
  reconcile?(attempt: ProviderAttempt): Promise<ReconciliationResult>;
}
```

Use discriminated result types for immediate audio, accepted provider job, voice resource + preview, explicit rejection, and unknown outcome. Stable provider idempotency key should represent a logical request, not change on retries of the same idempotent operation. No unsupported capabilities marked true by default. Central registry maps service/model to adapter and feature flag. Keep provider-specific pricing/meter logic versioned. Use mocked deterministic adapters first; never pretend mock results are real provider generations.

### Gemini TTS (mandatory first)

Use Google Gen AI SDK (`@google/genai`) or documented REST API when SDK lacks functionality. Current official documentation describes Gemini 3.8 Flash TTS and Flash-Lite TTS, single/multi-speaker speech, and versioned endpoints; verify account availability, supported SDK version and current model IDs before enabling. Model selection and prices must be config-driven, not hardcoded from this document. Implement single-speaker speech first with prebuilt voice selection, optional style, language/model constraints, preview and download. Multi-speaker can follow if needed. Validate actual output MIME and PCM parameters; preserve native lossless WAV and generate mandatory MP3 variant as specified in §3.1. Validate output hard bounds and encoder runtime before enabling live models. Do not assume sample rate or output duration. Track input/output usage and actual cost source; if usage missing, mark estimated/unknown. Limit output bytes, text length and latency. Measure real p50/p95 and provider quotas in authorized spike.

### Gemini Voice Design (tentative)

Design a reusable custom voice from text description, store org-owned provider voice ID and optional verified preview metadata separately from the TTS artifact library, then select it for compatible TTS. Current Google docs expose a Voices endpoint and describe compatible 3.8 TTS models. Keep feature disabled until verifying creation, preview, TTS reuse, list/delete, usage billing, expiry and quota behavior. Earlier handoff cited 200 stored voices per project and one-year expiry; recheck current exact quota, billing and retention before implementation. Persist org ownership, provider ID, compatible model, expiry and lifecycle; never let one org access another org's voice. Voice creation can be billable and must target an explicit ACTIVE project and follow the same applicable reservation/attempt rules. Future voice-specific file/storage behavior must be validated before enabling; reusable voice identities are not audio artifacts. Recover known created resources without creating duplicate voices; handle resource creation without audio preview. Do not add voice cloning/replication unless explicitly scoped and consent/legal controls established.

### OpenRouter music and SFX (later)

Prior research considered Lyria music and Seed Audio SFX candidates. These are not confirmed implementation models. Verify dedicated endpoints, model IDs, account availability, output format/duration, pricing, commercial rights, sound-effect quality and request idempotency. OpenRouter has a generation metadata lookup for known IDs; it does not imply output recovery or idempotent re-submission for every endpoint. Treat as unknown until tested. Include credit purchase fee where applicable in internal provider expense and versioned estimates. Use same job engine, not independent billing logic. No alternate provider unless selected capability fails and team approves.

## 13. Asset storage and deletion

Use private S3 Standard bucket, block public access, encryption at rest (SSE-S3 initially), TLS-only bucket policy, least-privilege IAM, environment-specific bucket. Do not set expiry on retained successful assets. Temporary/uncommitted objects and incomplete multipart uploads may be cleaned with carefully scoped lifecycle rules; never apply lifecycle indiscriminately to successful attempt paths. Use tags/prefixes or database-driven cleanup, allow grace period longer than reconciliation window. Avoid orphan cleanup deleting a recoverable result. Consider versioning/backups based on retention policy; versioned deletion must also address old versions and delete markers if physical deletion is promised.

Apply the approved §3.1 contract. The API authorizes membership, org/project association, ACTIVE project and ACTIVE asset, retrieves the selected `asset_files` row and signs a short-lived GET locally with IAM credentials (5–15 minutes proposed). Browser streams MP3 or downloads WAV/MP3 directly from S3 with appropriate CORS and content headers; no DB access from browser or audio proxy. Treat signed URL as bearer credential and never log it. No new URL after deletion pending; old URLs may work until expiry or deletion.

```mermaid
sequenceDiagram
  participant B as Browser
  participant A as API Lambda via Gateway
  participant D as PostgreSQL
  participant S as Private S3
  B->>A: GET project asset URL + variant + JWT
  A->>D: Authorize membership + ACTIVE project/asset; read selected file key
  D-->>A: Key and verified metadata
  A->>A: Sign GET locally
  A-->>B: Short-lived URL + expiry
  B->>S: GET / Range using signed URL
  S-->>B: WAV download or MP3 bytes
```

Deletion is durable and serialized on the org. Project delete rejects active ACCEPTED/PROCESSING/RECONCILING jobs with 409 PROJECT_HAS_ACTIVE_JOBS; otherwise mark pending and block all new work/URLs. Asset deletion marks pending likewise. Worker cleans children, both variants and all required attempt objects/checkpoints/manifests in bounded batches, verifies removal (including versions if enabled), then releases used bytes once and erases creative data while preserving minimal financial/idempotency tombstones. Project completion requires all children/objects resolved, including erasure of failed-job inputs. Repeated deletes are safe, no restore/trash UI. Never release quota early; alert on backlog and reconcile late orphan uploads. Backup/provider retention is separately documented. See §3.1 for exact requirements.

## 14. Security and operational controls

- Cognito access token validation (issuer, client/audience, scopes, expiry, token_use); strict authorization on every org-scoped resource. Local verification should fail closed. Explicit exact CORS origins (including intended dev environment), no wildcard credentials. Helmet/CSP, input validation and safe errors.
- Public registration: verification, abuse throttling, account suspension, zero initial credits, per-org active-job limit, API throttles, input/output bounds and global budget. Validate provider rate quotas; add minimal shared limiter only if required before enabling live generation. Concurrency alone is not a rate limit; check budget and model enabled immediately before submission. Budget reservations include uncertain calls. Fail closed if pricing/limits missing.
- Use separate IAM roles for API and shared worker; allow only needed queue, bucket prefix and SSM access. Worker role covers generation, DLQ and maintenance combined; this is an explicit MVP tradeoff versus fine-grained separate roles. No IAM admin roles or static access keys in app/CI. API role signs only authorized GETs; worker role writes output and deletes only scoped objects. Use SSM standard SecureString, cached retrieval via Powertools, restricted decrypt permission. No secrets in repo, logs, queue or frontend env.
- TLS connections to Neon; pooled DB connections (initial pool max 1 per environment, tune and handle stale connections); separate migration privileges. Use transaction-scoped auth context if RLS enabled. Restore tests and backups before real public workloads.
- Admin endpoints independently enforce role, audit all grants, corrections, prices, provider pause/resume and manual reconciliation. No direct balance editing. Admin resolution must use state-machine/settlement services.
- Logs must redact prompts/scripts, secrets, tokens and raw audio. Structured logs include request_id, job_id, attempt_id, provider_request_id, safe error code and latency. Keep sensitive material out of telemetry. Metrics use low-cardinality dimensions (service/provider/environment only).

## 15. Infrastructure and deployment configuration

Initial values are proposals to validate against actual provider durations/quotas and regional account quotas. Define via CDK, not console-only changes. All regional AWS components use `ap-southeast-2`.

| Resource | Starting configuration |
|---|---|
| Lambda API | Node.js 26 ARM64 (`nodejs26.x`), 256–512 MB, timeout below HTTP integration limit (e.g. 20 sec); no AI generation inline |
| Generation worker | Node.js 26 ARM64 (`nodejs26.x`), 1 GB, 150 sec timeout, 180 sec lease; pinned local encoder, bounded /tmp, provider timeout leaves WAV/MP3/upload/settlement margin; benchmark before live enablement |
| Worker event routing | Same 1 GB worker for main queue, DLQ and schedule; bounded maintenance batches; no other Lambda |
| SQS Standard | batch size 1, window 0, visibility 900 sec, retention 4 days, maxReceiveCount 5 |
| DLQ | retention 14 days, visibility 900 sec (same worker timeout), batch size 1/window 0; same worker consumes; no redrive |
| Worker scaling | Main queue max concurrency 2, DLQ max concurrency 2, reserved concurrency unset by default; optional 6 only if account quota permits (4 queue slots + 2 schedule headroom), verify account quota and overlapping schedule behavior; provider calls capped by main mapping |
| EventBridge Scheduler | invoke same worker every 15 min; daily lightweight audit in branch; bounded retries, duplicate-safe, failure and missing heartbeat alarm |
| S3 | private, Sydney, Standard, safe temporary cleanup, persistent successful assets |
| API Gateway | HTTP API v2, JWT authorizer, route scopes, CORS, throttles; access logs redacted |
| Cognito | Essentials initially; Google OAuth preferred, email/password with default sender and verification, public app client, exact callback URLs; SES deferred per §6 |
| Neon | Sydney project preferred; Free development; Launch/appropriate paid recovery plan before sustained public production |
| CloudWatch | 14-day initial log retention, standard + low-cardinality custom metrics, SNS alerts |
| Secrets | SSM standard SecureString for DB/provider keys and versioned HMAC digest keys; config parameters separate |
| Vercel | Commercial Pro, root `frontend/`; independent build, no provider/DB secrets |

AWS recommends SQS visibility at least 6× function timeout plus batching window, and maxReceiveCount >=5. SQS mapping maximum concurrency is independent of reserved concurrency. Check actual Sydney quota with `aws lambda get-account-settings --region ap-southeast-2 --query AccountLimit`. AWS requires leaving 100 concurrency units unreserved when allocating reservations. Leave reservation unset on low-quota accounts; both mappings and scheduler share account capacity with API and other functions. Request quota increase if capacity testing shows insufficient headroom. If optionally enabling reservation, cover combined SQS mapping caps plus schedule headroom. No provisioned concurrency. A reserved concurrency allocation is not provisioned concurrency or a recurring idle compute charge. Lambda max execution is 15 minutes; if provider jobs exceed limit, use documented async submission/polling; consider another worker compute only if required. Account concurrency and regional availability must be checked before provisioning. Do not create VPC/NAT for these public endpoints. Use CDK cross-stack dependencies carefully (avoid circular references); set explicit environment, names, deletion protection/retention for prod data and scoped policies. Use separate dev/prod configurations, DBs, buckets, pools and provider keys; no production data in tests. Account-level services/budgets may not be region-bound.

### Monitoring and alarms

Minimum: alarm on first unexpected worker error, provider authentication error, first visible DLQ message and JobDeadLettered >= 1; Lambda errors/throttles, SQS age/backlog, DLQ age and terminal failure count, worker DLQ-mode failures, scheduler missing heartbeat/failed target, oldest accepted job, expired leases, unknown attempts, stale reservations, ledger mismatch, provider 429s, spend and cost per successful generation. Custom DB metrics emitted by maintenance/worker; metrics missing vs zero handled deliberately. SNS sends alerts to operator. AWS Budgets alerts are not hard caps. Add a runbook for queue backlog, provider pause, unknown billing, dead-letter investigation, credential rotation, rollback and restoration.

### Cost model (planning, not procurement quote)

Earlier uploaded reports were priced for US East, then Mumbai, and later Cloudflare hosting. Those totals are superseded. **Do not reuse Mumbai rates as Sydney rates or assume Cloudflare Free.** Obtain a Sydney AWS Pricing Calculator estimate before deployment; document current regional SKUs, currency, account allowances and taxes. No fresh complete Sydney SKU quote was requested or completed for this handoff.

Baseline inherited for modelling only: 1–2 users, 500 jobs/month, 10k HTTP calls, 5 GB stored/downloaded, ~15 seconds worker duration; actual durations/storage accumulate and must be measured. At 1 GB worker and 256 MB API/200 ms, base generation/API compute is ~8,000 GB-s monthly before recovery/retries. Typically within recurring Lambda free usage if available. Other small service consumption may also be near zero; verify account-wide free allowance and paid overages. Vercel Pro previously budgeted ~$20 per paid deploying seat per month; recheck current seats, usage credits and commercial terms (end users are not seats). Neon Free previously 100 CU-hours/project and 1 GB storage; paid Launch previous reference $0.106/CU-hour + $0.35/GB-month, verify current plan. Polling every minute may keep DB awake (0.25 CU × 730h = 182.5 CU-h); 15-minute scans with 5-minute suspension consume ~60.8 CU-h even without user activity. Do not sacrifice recovery for a free tier; use paid compute if needed. S3 retains assets until deletion; default 5 GB decimal logical quota per org counts both variants. Measure transient/manifests/orphans/versioning separately; track actual storage, encoder runtime and egress. Log/metrics/alarms, SMTP/SMS if used, domains, taxes, paid CI, data transfer and provider fees separately.

| Cost category | Estimate formula / action |
|---|---|
| Lambda | max(0, total GB-s − available free GB-s) × Sydney architecture rate + paid requests |
| API Gateway | calls by API tier × Sydney rate |
| SQS | send/receive/delete/empty polls/retries × regional rate after allowance |
| S3 | retained GB-month × Sydney Standard rate + requests + paid transfer |
| Cognito | active users and identity category by current plan; messaging extras |
| Neon | active CU-hours × current plan rate + storage/history/transfer |
| Vercel | Pro base/paid seats + usage overage |
| AI | sum of actual per-attempt token, duration or clip usage + provider fees, including failed/unknown exposure |

Record measured monthly budget after spike. For dev use mock providers; configure AWS/Neon/Vercel alerts plus hard application-level caps before enabling any paid inference. No claim of an exact monthly INR bill in this file.

## 16. Local development, configuration and CI/CD

Root Docker Compose runs local PostgreSQL for development and tests. Keep DB migrations repeatable. Use mock provider and local queue dispatch abstractions for unit tests; real AWS integration requires authorized sandbox. Do not claim local Express server alone exercises worker/recovery. Provide local scripts for running worker/maintenance or a deterministic integration harness. Test AWS-specific events in sandbox before deployment.

Suggested independent commands (implement package scripts before documenting them as runnable):

```bash
# root
 docker compose up -d postgres
# backend
 cd backend
 pnpm install
 pnpm db:migrate
 pnpm dev               # Express localhost:5000
 pnpm test
 pnpm test:integration
 pnpm typecheck
 pnpm build
# frontend (separate terminal)
 cd frontend
 pnpm install
 pnpm dev               # localhost:3000
# infra (separate terminal)
 cd infra
 pnpm install
 pnpm test
 pnpm cdk synth
```

Use separate terminal working directories; root `docker compose` and `cd` paths are examples. Never auto-run `cdk deploy` or paid provider scripts. Add a clear explicit live-spike guard.

Backend `.env.example` (placeholders, not secrets):

```dotenv
NODE_ENV=development
PORT=5000
AWS_REGION=ap-southeast-2
DATABASE_URL=
DATABASE_DIRECT_URL=
COGNITO_USER_POOL_ID=
COGNITO_CLIENT_ID=
COGNITO_ISSUER=
FRONTEND_URL=http://localhost:3000
S3_BUCKET_NAME=
SQS_QUEUE_URL=
SQS_DLQ_ARN=
SQS_GENERATION_ARN=
MAINTENANCE_INTERVAL_MINUTES=15
JOB_DISPATCH_DEADLINE_MINUTES=30
TTS_RECONCILIATION_MINUTES=15
MAX_RECONCILING_JOBS_PER_ORG=2
DEFAULT_STORAGE_QUOTA_BYTES=5000000000
# HMAC digest key versions and encoder settings supplied securely/configured per environment
SSM_PARAMETER_PREFIX=/film-assets/dev
GEMINI_API_KEY=
OPENROUTER_API_KEY=
PROVIDER_MODE=mock
LIVE_GENERATION_ENABLED=false
LOG_LEVEL=info
```

Production uses SSM values for DB/provider credentials, IAM execution roles for AWS; do not inject plaintext secrets into CDK outputs or frontend. Use Zod env schemas per handler so unrelated credentials are not required/accessible. All numeric business thresholds configurable and validated. Frontend public values:

```dotenv
NEXT_PUBLIC_API_URL=http://localhost:5000
NEXT_PUBLIC_AWS_REGION=ap-southeast-2
NEXT_PUBLIC_COGNITO_USER_POOL_ID=
NEXT_PUBLIC_COGNITO_CLIENT_ID=
NEXT_PUBLIC_COGNITO_DOMAIN=
```

Use Vercel environment configuration for approved origins and production API. Never place provider/DB credentials in NEXT_PUBLIC variables. CI: path filters for `frontend/**` and shared API contract changes; backend changes `backend/**`, `infra/**`, contract and workflow; run lint/typecheck/tests/build, generate/check OpenAPI drift and CDK assertions/synth. Use GitHub OIDC for AWS deployment roles with environment approval and no static AWS keys. During phase development, the operator personally initiates any AWS deployment workflow. Apply backward-compatible DB migrations as controlled release step; don't migrate on Lambda cold start. Vercel Git integration or CI deployment (choose one to avoid double deploy). Configure root directory `frontend`, appropriate build command and independent lockfile. Preview deployments use dev API/auth or approved callback origins, not production credentials. Run smoke tests against a dev/isolated worker before allowing a new version to consume production messages; keep known-good rollback version, mapping pause/resume runbook and compatible migrations. Run smoke tests after deploy. Keep rollback/runbook; don't revert destructive migrations automatically.

## 17. Test strategy and definition of done

Use actual PostgreSQL with Testcontainers for transaction/locking tests; mocks alone cannot prove financial correctness. Unit tests for estimator arithmetic, normalization, request hashes, state transitions and error classification. Integration tests for API auth/tenant scope, idempotent grants/reservation/settlement, direct dispatch, DLQ and recovery. Mock provider and AWS clients for fault injection; authorized real cloud smoke tests validate IAM, event mappings, Cognito/JWT/adapter, S3 CORS and alarms. Browser tests for sign-in, estimate, generation/history, playback/download, credit display/admin. Use targeted concurrency tests and basic smoke tests; extensive k6 load tests and chaos tooling deferred until scaling. Do not load-test paid external APIs without approval.

Definition of done: implemented code (not only files/stubs), migrations, tests passing, typecheck/lint/build passing, updated contract/docs, explicit failure behavior, no secrets and deployment/config validation for cloud tasks. Do not mark a task as complete merely because a plan exists. Pending provider spikes, account provisioning, approvals and unrun tests remain unchecked. Record evidence in progress log.

## 18. Living implementation checklist

The original planning baseline had all boxes unchecked. Current completion evidence is recorded in §20 and SESSION_LOG.md. Check only the specific items completed and verified. Start with Phase 0, then Phase 1 and subsequent backend foundation; stop before implementing full frontend until foundation accepted. A phase is complete only when its gate passes; dependencies and team review may change order. Voice Design is tentative; SFX/BGM later.

### Phase 0 — Repository and local foundations

- [x] Inspect repo, establish root structure and Git ignore/README; preserve actual files.
- [x] Initialize independent backend and infra TypeScript/pnpm packages; minimal frontend directory or skeleton only.
- [x] Pin runtime/package versions; strict TS, lint, format, scripts and lockfiles.
- [x] Configure local PostgreSQL Docker Compose, test env and mock provider mode.
- [x] Add env validation, configuration defaults, structured logging and error model.
- [x] Create Express app/server separation and health endpoint; Supertest verifies it.
- [x] Establish OpenAPI contract generation and CI path filters.
- [x] Record decisions, open questions, approved budgets and deployment authorization requirements.

**Gate:** clean install, local health endpoint, typecheck/lint/tests/build and reproducible local DB setup.

### Phase 1A — AWS infrastructure definitions and local infrastructure tests

- [x] Implement CDK Sydney environment with API Gateway, Lambda entry points, SQS/DLQ, private S3, Scheduler, IAM, SSM references and CloudWatch/SNS.
- [x] Ensure handler entry points/bundles compile; use minimal non-production handlers until business modules ready.
- [ ] Configure Cognito email/password, verification and Google OAuth/PKCE public app client, callbacks and route authorizers.
- [ ] Configure dev/prod isolation, OIDC deployment roles, data retention policies and account quotas; verify Sydney concurrency and synth with reservation omitted by default.
- [x] Add CDK assertions: region, private bucket, no NAT, queue timeout/retention, scoped roles, schedules and alarms.
- [ ] Verify Neon Sydney project/plan, pooled and direct TLS connections, migrate local DB and prepare dev DB credentials.
- [ ] Set actual regional pricing/budget alerts and live-generation disabled by default.
- [ ] Synthesize infrastructure successfully. The operator manually executes the dev AWS deployment and any smoke tests that change live AWS state. Live read-only checks by the agent require explicit approval.

**Gate:** CDK synth/tests, known configuration, secure dev infrastructure verified when deployed. No paid inference.

Local Phase 1 synthesis and assertions are verified. Google and exact hosted frontend settings, the regional cost estimate and budget notifications, the direct Neon path, dev deployment and live smoke tests remain open. The operator reported 400 total and 400 unreserved Lambda concurrency, two existing budgets, and an absent dev toolkit stack. See the Phase 1B session record. Both queue mappings and the schedule default to disabled for the wiring-only worker. See the [operator handoff](infra/README.md).

### Phase 1B — Local development environment and emulation

Use the approved local-first architecture in ADR 0002 and LOCAL_DEVELOPMENT.md. Local acceptance includes isolated startup, repeatable seed/reset, SDK storage/queue probes, signed access tokens, native encoding and bundled handler invocation. The local gate passed on Linux amd64, including the full reset/seed lifecycle and two handler smoke tests in the ARM64 runtime under QEMU. Track service-specific limitations separately. Deferred deployment does not block local milestones. The Phase 1A operator runbook remains the deployment procedure.

### Phase 2 — Database schema and migrations, identity and API

- [ ] Create initial Drizzle schemas, constraints, indexes and migrations; migration rollback/forward strategy documented.
- [ ] Implement DB transaction abstraction and pooled connection setup; migration role separation.
- [ ] Implement local/deployed token verification, authorization and request ID middleware.
- [ ] First-login transactional profile + personal org + membership + zero credit account + default storage account; no default project.
- [ ] Personal organization only, team-ready membership schema and tenant isolation tests; team endpoints/UI absent.
- [ ] Admin bootstrap/RBAC/audit and account controls; no self-escalation.
- [ ] Implement paginated profile/org/project/job/artifact/balance/storage contracts and consistent errors; explicit project CRUD, tenant constraints and lifecycle.
- [ ] Add OpenAPI schemas and generated contract verification.

**Gate:** real database integration tests, auth and cross-tenant tests pass.

### Phase 3 — Financial foundation and durable job engine

- [ ] Implement versioned pricing, deterministic integer estimator and max-authorized-credit checks (no stored quote).
- [ ] Implement manual admin grants, immutable ledger, credit accounts/reservations/settlement/release.
- [ ] Add atomic credit and storage reservation, ACTIVE project check, one-active-job check, ledger and idempotent durable job creation; budget exposure reserved at provider submission.
- [ ] Implement direct bounded SQS dispatch after commit, accepted-job redispatch cooldown and recovery.
- [ ] Implement five-state lifecycle, atomic claims, attempt records, execution token, leases and terminal-state protection.
- [ ] Implement one global monthly budget, attempt cost exposure, per-org active-job limit, input limits, provider kill switch and quota validation.
- [ ] Implement mock provider through SQS worker; persist test WAV, checkpoint, MP3 and final manifest; publish both variants and settle credits/storage atomically.
- [ ] Implement variant-specific S3 URL authorization and durable project/asset deletion, physical removal verification, quota release and creative-data erasure.
- [ ] Implement same-worker DLQ terminal refund and scheduled sweep, including lost dispatch, expired leases and lightweight financial check; no separate recovery Lambda.
- [ ] Add short capability-dependent deadline policy, exclude RECONCILING from active limit, bound unresolved jobs and implement unknown outcome handling, no automatic paid-call retry, no DLQ redrive, no late recharge.
- [ ] Run concurrency, fault injection and financial invariant tests in §19.

**Gate:** complete mock generation path, durable recovery, no double spending/charging/refunding; backend foundation accepted. This is the initial Codex implementation target, not a public launch.

### Phase 4 — Gemini TTS backend vertical slice

- [ ] Authorized provider spike: exact model/endpoint, SDK, paid pricing, rate quotas, output format, usage, timeout, idempotency and recovery; record in `docs/provider-spikes.md`.
- [ ] Approve credit denomination, multiplier, estimate buffer, refund/unknown cost policy, provider spending cap.
- [ ] Implement Gemini TTS adapter and configurable prebuilt voice catalog; validate payload/output, native WAV handling and bounded MP3 encoder.
- [ ] Enable only explicitly validated models; test adapter failure/unknown behavior with mocks.
- [ ] Persist real usage and cost reconciliation; verify provider costs with authorized controlled calls.
- [ ] Verify end-to-end API, queue, S3, playback URL and settlement in approved dev environment.

**Gate:** TTS backend works reliably and pricing is backed by real evidence.

### Phase 5 — Frontend, admin dashboard and internal beta

- [ ] Implement Next.js shell, Cognito Google/email signup/login/logout, password reset and verified sessions.
- [ ] Integrate typed API client, TanStack Query, personal organization context (no switching/invitations UI).
- [ ] Build TTS form, live estimate, authorization confirmation, generation status polling/history.
- [ ] Build project creation/selection, flat artifact library, title edits, MP3 player, WAV/MP3 downloads, project/asset deletion and quota/credit views.
- [ ] Build admin user/org management, manual grants, audit, pricing/model controls, jobs/failures and provider cost dashboards.
- [ ] Deploy Vercel commercial plan with root `frontend/`, correct environment/CORS/callbacks.
- [ ] Minimal Playwright smoke tests, accessibility basics, error/empty/loading states, mobile/desktop layout.
- [ ] Conduct 1–2 user controlled beta, observe provider cost, latency, queue/backlog and database consumption.

**Gate:** complete TTS user experience and admin controls in beta; no public paid inference until release gate.

### Phase 6 — Tentative Voice Design release

- [ ] Verify Gemini voice creation/preview/reuse/delete, supported model, quota/expiry and cost; team explicitly approves scope.
- [ ] Implement org-owned voice schema/lifecycle and voice-design adapter through same project-targeted job engine; keep reusable voice identities separate from audio artifacts.
- [ ] Implement feature-gated voice creation UI, audition, list, selection, deletion and expiry warnings.
- [ ] Test provider resource ambiguity and ownership; enforce quotas and billing.
- [ ] Run end-to-end tests and approve before enabling.

**Gate:** Voice Design either verified and enabled or explicitly deferred; TTS must remain usable independently.

### Phase 7 — Production hardening and public release

- [ ] Complete all required failure scenarios, auth/tenant tests and deployment smoke tests.
- [ ] Validate backups and restore, monitoring alarms, recovery runbook, security review, secrets rotation and admin MFA.
- [ ] Verify commercial output rights, privacy/data retention, user terms and acceptable-use restrictions.
- [ ] Verify budgets, rate limits, signup abuse controls, no default paid credits and real pricing snapshots.
- [ ] Confirm operational owner, first-failure alarms, queue mapping pause/resume, rollback and manual reconciliation procedures.
- [ ] Verify Google OAuth and default email quota/error UX; review email capacity before expanding email/password signup (SES deferred, not MVP provisioning).
- [ ] Run targeted concurrent mock generation and verify provider quota behavior within approved limits; defer full k6 load suite.
- [ ] Obtain public launch approval and enable only validated services.

**Gate:** team approves production readiness; public signup does not imply credits or uncapped generation.

### Phase 8 — Later SFX and BGM (not MVP)

- [ ] OpenRouter SFX spike; validate actual dedicated output/quality, rate, rights, endpoints and cost.
- [ ] OpenRouter BGM spike; validate model duration, pricing and availability.
- [ ] Implement adapters and pricing meters; no new credit engine.
- [ ] Add forms, previews, asset categorization and feature flags.
- [ ] Integration, cost/retry and end-to-end tests; approve rollout independently for each service.
- [ ] Measure workloads before introducing separate queues, container workers or other infrastructure.

### Phase 9 — Later team and scale features (not MVP)

- [ ] Add team creation, invitations, workspace switching and roles using existing org/membership schema; review RLS and tenant isolation.
- [ ] Decide payment/top-up/subscription and commercial credit policy; extend existing ledger, not a second accounting system.
- [ ] Add generalized outbox, separate worker modes/functions, dedicated queues, rate-limit store, provider fallback or longer workers only when measured requirements justify them.
- [ ] Add full load testing, advanced analytics and other media types only after product scope approval.

### Approved project/artifact implementation tasks (execute in existing phases, not a new deployment)

- [ ] Phase 2: Implement project, storage account and asset file schemas; composite foreign keys, lifecycle indexes, UUIDs and tombstones.
- [ ] Phase 2: Implement project CRUD, cursor pagination, title/name-only PATCH, storage read/admin quota edit and project-aware authorization; no default project.
- [ ] Phase 3: Implement versioned keyed request digests and retention/rotation policy; replay after erasure never generates again.
- [ ] Phase 3: Implement byte-bound estimation, atomic storage reservations, exact commit/release and consistent org-first lock order alongside credits.
- [ ] Phase 3/4: Implement pinned encoder packaging and licensing/security review, native WAV validation, MP3 validation and hard output caps; benchmark /tmp, memory and worker timing.
- [ ] Phase 3/4: Implement immutable WAV checkpoint, final dual-file manifest, fenced local-only recovery and preserved expense evidence.
- [ ] Phase 3: Implement durable project/asset deletion, child/attempt cleanup, quota release, creative erasure and orphan monitoring.
- [ ] Phase 5: Implement project-scoped TTS UI, flat type-filtered artifact library, variant access, quota display, quota/deletion errors and audited admin quota UI.
- [ ] Phase 7: Document digest-key retention, failed-input privacy policy, backup/provider retention and verify cleanup under failure.

## 19. Failure and acceptance test checklist

Keep separate from implementation checklist. Use real PostgreSQL for concurrency/transactions and fault injection for external effects; mark only actual passing tests with evidence.

### API, identity and financial invariants

- [ ] Duplicate request with same key returns same job/reservation; different canonical payload returns conflict.
- [ ] Concurrent first-login requests create exactly one personal organization.
- [ ] Concurrent requests cannot overspend credits or provider budget.
- [ ] Admin grant replay is idempotent; unauthorized grants denied.
- [ ] Mid-transaction failure rolls back reservation, job and ledger.
- [ ] Settlement and release race: only one terminal transition; duplicate refund harmless.
- [ ] Actual charge below reservation releases excess; overage cannot overcharge user.
- [ ] Ledger sums match account balances; audit detects deliberate mismatch without silent repair.
- [ ] Expired/wrong issuer/wrong client/ID token rejected; forged roles denied.
- [ ] Cross-org jobs, voices, assets and signed URLs denied; revoked member denied.

### Queue / execution / provider failures

- [ ] DB commit succeeds but immediate dispatch fails; maintenance dispatches accepted job.
- [ ] API crashes after SQS send; duplicate dispatch causes one claim.
- [ ] Message arrives before dispatch timestamp update; ACCEPTED job claim works.
- [ ] Two workers claim same job; only one succeeds.
- [ ] Worker crashes in PREPARED before provider submission; expired owner fenced and safe dispatch recovered.
- [ ] Worker crashes after SUBMITTING; no blind new inference.
- [ ] Lease expires; stale worker cannot submit/finalize or override newer execution owner.
- [ ] SQS message lost/expired; durable recovery schedules replacement.
- [ ] Provider explicit non-billable 429 -> terminal failure/refund; no automatic provider retry.
- [ ] Provider 5xx/timeout after acceptance -> reconciliation, not assumed free failure.
- [ ] Provider succeeds but worker crashes before persisting output -> recover or unknown, not blind regenerate.
- [ ] S3 upload succeeds but manifest/DB finalization fails -> recover without new inference when possible before terminal DLQ/deadline; orphan retained safely if job closed.
- [ ] DLQ receives eligible current job -> FAILED and release atomically, then message acknowledged; stale DLQ cannot fail completed job or active lease.
- [ ] DLQ handler DB transaction fails -> message not acknowledged; retry later releases once.
- [ ] Duplicate DLQ delivery after refund commit -> no duplicate release; original job record remains.
- [ ] Same worker routes main/DLQ/scheduled events correctly; no AI call in DLQ or scheduled branch; capacity headroom tested.
- [ ] Old queue message delivered after refund -> no recharge or reopen; new user job required.
- [ ] Maintenance duplicate/overlap -> consistent state; missed run alarm works.
- [ ] Unknown expense retained even after customer deadline refund; late result does not recharge.
- [ ] Ambiguous TTS does not occupy active generation slot; unresolved-job cap enforced under concurrent admission; 15-minute reconciliation deadline is not extended by scans.
- [ ] Provider credential failure pauses admission and redispatch; new requests reserve no credits, queued unsubmitted jobs fail/refund without burning retries; in-flight cost retained.
- [ ] Low-concurrency deployment synthesizes without reservation; test API/DLQ/scheduler capacity and operator pause/rollback.
- [ ] First DLQ delivery alerts even if immediately drained; duplicate alert does not duplicate refund.

### Security, storage and operations

- [ ] S3 public access blocked, unauthorized signer requests rejected, direct signed downloads work.
- [ ] Asset deletion persists across crash and retries; successful asset is not accidentally expired.
- [ ] Orphan cleanup cannot delete recoverable or finalized output; stale workers cannot resurrect deleted assets.
- [ ] No secrets, tokens, prompts or signed URLs in logs/queues/client bundles.
- [ ] Provider quotas and budget cap hold under concurrent load; disabled provider cannot be called.
- [ ] CloudWatch/SNS alerts and failed maintenance/DLQ alerts verified in sandbox.
- [ ] Backup/restore and backward-compatible deployment tested.
- [ ] Google OAuth verified-email path works without redundant verification email; default sender quota errors handled without bypassing verification or account recovery.
- [ ] Full TTS sign-in -> grant -> estimate -> generation -> playback/download -> ledger workflow passes.

### Project, artifact and storage acceptance tests (approved contract)

- [ ] First-login creates exactly one storage account at decimal 5 GB and no default project; generation without explicit ACTIVE project rejected.
- [ ] Cross-org/project IDs, mismatched asset/job/attempt IDs and unauthorized variants denied at API and DB constraints; PATCH cannot move ownership.
- [ ] Concurrent project delete vs admission/claim/finalization cannot publish after pending; project delete with any active/reconciling job returns 409 without hiding project.
- [ ] Concurrent admissions cannot exceed quota; quota edits below used + reserved fail; quota rejection rolls back all credit/storage reservations.
- [ ] Actual output above hard reservation fails/refunds, publishes nothing; terminal failures and duplicate DLQ release storage exactly once.
- [ ] Successful TTS creates one asset and exactly one WAV + MP3 file; byte totals equal actual variants; duplicate idempotency key cannot create another artifact.
- [ ] Crash after WAV/checkpoint, before MP3 or before final DB commit recovers under fresh token without provider inference; fixed deadline not extended; known cost preserved on encoding failure.
- [ ] Stale worker cannot overwrite immutable variants, finalize partial assets or resurrect deleted objects; late uploads swept as orphans.
- [ ] Variant-specific presigned GET returns correct bytes only after completion; pending/deleted assets/projects cannot obtain URLs; old URL behavior documented.
- [ ] Partial S3 deletion or failed version cleanup retains used quota; repeated completion decrements exactly once; project deletion waits for children, manifests and failed-job creative erasure.
- [ ] Deleted job replay matches retained HMAC/version without plaintext, returns minimal tombstone; changed request conflicts, retired digest keys do not cause regeneration.
- [ ] Real ARM64-compatible encoder meets measured memory, /tmp, size and deadline constraints; unbounded/unsupported models remain disabled.
- [ ] Storage reconciliation reports mismatches, actual S3 bytes, orphan/deletion backlog without silently adjusting balances; logs/manifests omit creative text and keys omit names/prompts.

## 20. Progress log (append-only session summaries)

| Date | Phase/task IDs | Evidence / commands | Results / blockers | Next action |
|---|---|---|---|---|
| 2026-12-07 | Planning | PROJECT_CONTEXT.md generated from prior handoff and final user decisions | No implementation or deployment performed; all checklist items unchecked | Begin Phase 0 and Phase 1; verify real repo |
| 2026-12-07 | Product context revision | Expanded Section 1 with product vision, service catalog, personas, feature inventory, user journey and release boundaries | Documentation only; no code, tests or deployment; checklist unchanged | Begin Phase 0 and Phase 1 |

| 2026-12-07 | Simplified MVP revision | User confirmed personal-only MVP, public signup/manual credits, TTS first, unknown outcome refund; revised to two Lambda deployments and terminal DLQ handling | Documentation only; all implementation and test tasks unchecked; proposed scheduling/capacity defaults need sandbox validation | Begin Phase 0/1 with mock generation and verify failure paths |

| 2026-12-07 | Operational safeguards revision | Short ambiguity window, active-job exclusion, optional concurrency reservation, provider pause/rollback and first-DLQ alert; Google-first with SES deferred | Documentation only; no account quota or provider integration tested; all new tasks unchecked | Begin Phase 0/1 |

| 2026-12-07 | Approved project/artifact contract | Integrated supplied §3.1 and aligned model, API, storage/encoding, deletion, workflow and checklist | Documentation only; no code, migrations, provider tests or deployment performed | Implement in existing phases; validate encoder and retention policies |

| 2026-12-08 | Phase 0 local foundations | Three clean frozen installs, format/lint/typecheck/build, OpenAPI drift, 3 unit + 1 local PostgreSQL integration tests and compiled health smoke passed | Phase 0 local gate passed; CI workflows validated locally, hosted run pending | Operator review; stop before Phase 1 |

| 2026-12-08 | Phase 0 development connection | Authorized Neon SELECT 1 and dev:neon startup smoke passed | Existing backend environment used; local CI isolation retained | Operator review |

| 2026-12-08 | Phase 0 runtime update | Node 26.14.0 frozen installs and checks passed across all packages; 3 unit + 1 integration test and contract reproduction passed | Node 26 LTS chosen for both planned Lambdas in ADR 0001; hosted CI and Lambda checks pending | Review runtime upgrade |

| 2026-12-08 | Phase 1 local AWS foundation | Sydney CDK and Lambda bundles, local CI wiring, 7 CDK assertion tests, 2 bundle tests, 3 unit tests and 1 local PostgreSQL test passed | Credential-free strict synth passed. Account quotas, costs, Google/Neon settings, dev deployment and smoke tests remain open | Operator preflight and dev deployment per infra/README.md |

| 2026-12-08 | Phase 1B local-first environment | Compose lifecycle, local SDK/JWT/audio/queue suite, ARM64 bundle smoke, previous CDK assertions and strict synth passed | Deployment deferred. Owner-reported AWS setup is in SESSION_LOG.md | Review before separate Phase 2 assignment |

After each session, add a row with commit/files, actual command outputs or test counts, incomplete items and next step. Do not claim deployment or test success without evidence. Keep this document aligned with actual repository as decisions evolve; use ADRs for major changes.

## 21. Reference material and verification

Long-term decisions retained: organization/project ownership, logical artifacts with physical variants, quota accounting, append-only ledger, immutable pricing snapshots, separate job/attempt and customer/platform expense records, provider adapter boundary, media-type metadata, explicit API contracts and IaC. These avoid expensive migrations when adding teams, paid credits, other providers and media. Deferred components can be introduced independently: general outbox for multiple event types, publisher/maintenance functions for isolation, rate limiting as measured, RLS before broader tenant rollout, advanced load tests, provider fallback only with safe outcome evidence. The two-function choice shares worker IAM and concurrency/failure domain; it reduces deployments, not necessarily AWS invocation spend. Prior cost estimates remain planning only; no new Sydney SKU quote or code audit performed.


Original context: `film-assets-platform-handoff.md` and `AI Film Assets Platform — Infra Cost Analysis and Stack Recommendation.md`, plus subsequent architecture review, Express choice, monorepo layout and final user answers. The latest MVP decisions take precedence over prior five-Lambda, generalized outbox, team-management, retry and quote subsystem designs, as well as US/Mumbai prices, Cloudflare, Hono, external credit-code integration and invite-only access. Approved project/artifact contract supplied 2026-12-07 is reproduced in §3.1 and supersedes older org-only generation, single-file storage and deletion designs. Existing onboarding, engineering reference and workflow PDFs predate this revision; regenerate those diagrams before relying on them for project/variant/quota details. This is a specification, not an implementation or code audit.

Authoritative references for implementers (selected checks performed 2026-12-07; recheck versions, prices and account-specific behavior before deployment):

- [AWS transactional outbox pattern](https://docs.aws.amazon.com/prescriptive-guidance/latest/cloud-design-patterns/transactional-outbox.html)
- [Lambda SQS event source mapping and automatic acknowledgement](https://docs.aws.amazon.com/lambda/latest/dg/with-sqs.html), [SQS DLQ retention](https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/setting-up-dead-letter-queue-retention.html), [EventBridge Scheduler Lambda targets](https://docs.aws.amazon.com/lambda/latest/dg/with-eventbridge-scheduler.html) — checked for this revision.
- [Lambda SQS configuration and retries](https://docs.aws.amazon.com/lambda/latest/dg/services-sqs-configure.html) and [scaling configuration](https://docs.aws.amazon.com/lambda/latest/dg/services-sqs-scaling.html)
- [Lambda Node.js runtimes](https://docs.aws.amazon.com/lambda/latest/dg/lambda-nodejs.html)
- [API Gateway JWT authorizers](https://docs.aws.amazon.com/apigateway/latest/developerguide/http-api-jwt-authorizer.html)
- [Cognito email quotas](https://docs.aws.amazon.com/cognito/latest/developerguide/quotas.html), [email settings](https://docs.aws.amazon.com/cognito/latest/developerguide/user-pool-email.html), [reserved concurrency](https://docs.aws.amazon.com/lambda/latest/dg/configuration-concurrency.html), [mapping pause/resume](https://docs.aws.amazon.com/lambda/latest/api/API_UpdateEventSourceMapping.html) — operational safeguards revision.
- [Cognito developer guide](https://docs.aws.amazon.com/cognito/latest/developerguide/what-is-amazon-cognito.html)
- [S3 presigned URLs](https://docs.aws.amazon.com/AmazonS3/latest/userguide/using-presigned-url.html) and [conditional writes](https://docs.aws.amazon.com/AmazonS3/latest/userguide/conditional-writes.html)
- [Neon regions](https://neon.com/docs/introduction/regions), [connection pooling](https://neon.com/docs/connect/connection-pooling), [pricing](https://neon.com/pricing)
- [PostgreSQL locking and SKIP LOCKED](https://www.postgresql.org/docs/current/sql-select.html)
- [Gemini speech generation](https://ai.google.dev/gemini-api/docs/speech-generation), [Voice Design](https://ai.google.dev/gemini-api/docs/voice-design), [pricing](https://ai.google.dev/gemini-api/docs/pricing)
- [OpenRouter generation metadata](https://openrouter.ai/docs/api/api-reference/generations/get-generation), [pricing](https://openrouter.ai/pricing)
- [Vercel pricing](https://vercel.com/pricing) and [commercial-use guidelines](https://vercel.com/docs/limits/fair-use-guidelines)
- [AWS Pricing Calculator](https://calculator.aws/) — choose Sydney; no old Mumbai quote substitution.
- [Serverless Express](https://github.com/CodeGenieApp/serverless-express), [Drizzle docs](https://orm.drizzle.team/docs/overview), [AWS CDK](https://docs.aws.amazon.com/cdk/v2/guide/home.html)

**Immediate next action for Codex:** Read this file, inspect the repo, scaffold Phase 0 and implement the infrastructure/backend foundation in dependency order. Do not generate the complete frontend, enable unverified models, deploy paid resources, or mark unfinished tasks complete. Update this checklist and progress log after verified work.
