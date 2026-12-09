# Approved workflow extracts and historical task-map evidence

The approved excerpts govern workflow semantics. The Word task-map extract below records the older proposed interfaces behind the unit tests. Read both with the discrepancy register. The three embedded diagrams are summarized in the master.

## Approved extracts from PROJECT_CONTEXT.md

Personal organizations are the tenant boundary. Jobs and the organization-wide asset library independently support nullable project associations. A supplied project must belong to the organization and be ACTIVE for new work. The original job project remains historical. Asset placement can change within an organization or become unfiled. No automatic default project, public sharing, or cross-organization moves. Team management stays deferred.

Each successful TTS job publishes one logical asset with one verified original WAV. Keep title, duration, format, exact bytes, checksum and generation relationships. Use immutable project-independent keys under `org/{org_id}/jobs/{job_id}/attempts/{attempt_id}/`. Retain an immutable manifest with verified WAV, identity, pricing/usage and settlement evidence. Validate PCM and output bounds and wrap PCM without unnecessary resampling. Recovery uses the saved WAV and manifest under a fresh fence and fixed deadline. Never repeat a submitted paid call. Monitor actual storage, orphans and spend. No storage quota or storage accounting subsystem.

Projects support ACTIVE, ARCHIVED, TRASHED, PURGE_PENDING and DELETED. Assets support the same lifecycle apart from ARCHIVED. Archive blocks new generation but permits ordinary authorized WAV access. Trash preserves data and denies ordinary URLs. Reject project trash with 409 PROJECT_HAS_ACTIVE_JOBS while an original associated job is nonterminal. Trash currently assigned active assets with parent provenance and restore only those assets when restoring the parent. Independently trashed assets can restore as unfiled if the parent is unavailable. An archived project's prior state is preserved across trash and restoration. Existing signed links can last until expiry or object deletion.

Recycle-bin retention defaults to **15 days**, after which existing Worker maintenance requests irreversible purge. The owner may request earlier purge. Phase 3 implements physical cleanup and automatic expiration. PURGE_PENDING closes restoration. Delete physical objects and confirm cleanup before erasing creative data and tombstoning. Keep financial and versioned HMAC replay evidence. Preserve creative input needed by a retained asset moved elsewhere. No stale publication or restoration after purge.

Use organization-scoped jobs, estimates, history and assets with optional project IDs or filters. Use cursor pagination, consistent authorization and error contracts. The URL endpoint signs the original WAV. The browser plays and downloads WAV directly. Phase 5 evaluates lazy browser-side 128 kbps MP3 conversion, using a Web Worker where appropriate. Verify browser support, licensing, size, quality, memory, mobile performance and time before choosing an encoder. Conversion failure leaves WAV, job state and credits intact.

See [ADR 0003](docs/adr/0003-optional-projects-wav-retention.md) and the [revised task map](docs/phase-2-task-map.md).

Credits are integer customer units; provider expense is integer micro-USD. New users get zero credits. Admin grant must be positive, authorized, idempotent and audited. No payments/subscriptions.

### Estimation and reservation

Use immutable pricing versions and exact integer/rational arithmetic, including model input/output usage, provider fees and configured buffer. Example (not production rates):

```
estimated_direct_cost = sum(ceil(usage_units * unit_price / unit_denominator)) + provider_fee
estimated_credits = ceil(estimated_direct_cost * multiplier / micro_usd_per_credit)
reservation = policy_defined_upper_estimate
```

Estimate endpoint returns expected and maximum credits. No stored/signed quote subsystem. Client submits `max_authorized_credits`; backend recalculates from active pricing, rejects with fresh estimate if required reservation exceeds authorization, and snapshots pricing/inputs on accepted job. No provider inference in estimates. Reject missing pricing or caps.

In one transaction, serialize duplicate idempotency requests and org active-job admission, verify optional project ACTIVE, reserve credits, create job and reservations, update balances, and append ledger. Example balance operation:

```sql
UPDATE credit_accounts
SET available = available - $2, reserved = reserved + $2
WHERE org_id = $1 AND available >= $2
RETURNING available, reserved;
```

Validate positive amount, consistent lock order, same transaction handle across repositories. No returned row means insufficient credits. Same request key/hash returns same job; changed hash returns 409. Reserve and create before external generation; settle in a separate atomic transaction later.

### Settlement and failure

100 available -> reserve 10 -> 90 available / 10 reserved -> actual successful charge 8 -> 92 available / 0 reserved / 8 spent. Successful charge cannot exceed authorization/reservation; platform absorbs overage. Eligible terminal failure (including DLQ) -> 100 available / 0 reserved. Release credit reservations exactly once in same transaction as FAILED status, failure audit and ledger entry. Use conditional reservation transition and unique operation keys. No duplicate charge/refund, no reopening terminal job. Regeneration requires a new request and reservation. Existing output with unknown actual cost: reconcile until deadline; if still unresolved close FAILED and release credits rather than charge unverified cost; quarantine/delete orphan output after safe grace period. Unknown costs are not zero.

### Simple platform budget

One monthly global budget row, not per-provider buckets. Before submission, in transaction with durable SUBMITTING phase, atomically reserve conservative cost exposure for attempt: require committed + reserved + new exposure <= approved limit. Store budget month and exposure on attempt. On confirmed cost move reservation to committed actual; on proven non-billable outcome release; unknown retains conservative exposure until reviewed, even after customer release. Preserve original month across month boundary; include unresolved prior-month exposures in new-spend guard (or conservatively pause live generation until reviewed). Actual overage may exceed configured cap; record, pause generation and alert. Budget is a backend admission guard, not a guarantee against external costs. Limit worker concurrency to 2, ACCEPTED/PROCESSING jobs per org to 1 and bound RECONCILING jobs to 2, bound text/output, API throttle, admin kill switch. Validate provider quotas before live use; if these controls cannot enforce provider RPM/token caps, implement minimal shared limiter or lower rate before enabling. No complex quota subsystem until measured need.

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
  A->>DB: Transaction: check project, commit job, credit reservation and ledger
  DB-->>A: Commit
  A->>Q: Best-effort bounded send job ID
  A-->>U: 202 Accepted even if send fails after commit
  Q->>W: At-least-once delivery
  W->>DB: Atomic claim + PREPARED attempt + lease
  W->>DB: Reserve spend and record SUBMITTING
  W->>AI: Submit once
  AI-->>W: Output / usage
  W->>S: Persist original WAV and verified manifest
  W->>DB: Transaction: asset, expense, credits, COMPLETED
  W-->>Q: Success; AWS removes message
  U->>A: Poll and request asset URL
  A-->>U: Authorized presigned URL
  U->>S: Playback/download
```

### 10.1 Durable acceptance and direct dispatch

Validate membership, account status, model, bounded input and credit authorization. Validate the project when supplied. Under the organization lock commit the durable job and credit reservation before SQS dispatch. Enforce active/reconciling limits and repair missed dispatch.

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

In one short transaction check current ownership, deadline, optional project ACTIVE, provider enabled and budget; reserve spend and commit SUBMITTING before calling provider. Disable SDK auto-retry/fallback for paid requests where possible; verify SDK behavior. Record provider identifiers/usage immediately when available. A crash after SUBMITTING but before call is conservatively ambiguous. Never repeat paid call automatically in MVP. A confirmed provider rejection fails the job and releases customer credits; a timeout/ambiguous response records UNKNOWN and RECONCILING with resolution_deadline = transition time + configurable 15 minutes for TTS. If no recoverable result is conclusively established and ownership safely resolved, fail/refund immediately instead of waiting. On expired SUBMITTING use the lease expiry as the ambiguity start time, not a fresh rolling deadline. Repeated scans never extend this deadline. Retry only infrastructure operations that cannot duplicate a paid request; a new customer submission is a new job.

Validate and persist the original WAV and immutable manifest before finalization. Recover verified WAV under a fresh fence within the original deadline. Finalize one asset and its credit settlement atomically. Preserve known provider cost on persistence failure.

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

Job states: ACCEPTED, PROCESSING, RECONCILING, COMPLETED, FAILED. Attempt phases: PREPARED, SUBMITTING, SUCCEEDED, REJECTED, UNKNOWN; add async provider states only when a future adapter requires them. Credit settlement: RESERVED -> SETTLED or RELEASED once.

### DLQ: fail, release, acknowledge

Main queue redrive policy moves exhausted messages to DLQ. Attach a second SQS event source mapping to the same worker. Route by trusted queue ARN. No DLQ redrive, no AI calls in DLQ branch. Process one message at a time:

1. Validate envelope, lock referenced job. Missing/malformed message: log sanitized correlation and alert; persist failure diagnostic where possible, then acknowledge only after documented disposition; no credit action without a valid job.
2. COMPLETED or FAILED: stale/duplicate; acknowledge without changing settlement.
3. Active unexpired PROCESSING or RECONCILING recovery lease: do not fail a live execution because a duplicate message reached DLQ. Acknowledge after durable audit/diagnostic; active worker or scheduled sweep owns eventual resolution. Never revoke an active worker merely due to duplicate delivery.
4. Otherwise (ACCEPTED, expired PROCESSING, RECONCILING with no active owner): atomically fence execution, mark FAILED, release credit reservations exactly once, record safe error `GENERATION_FAILED` / internal reason `DLQ_EXHAUSTED`, preserve attempt expense (UNKNOWN if potentially submitted), and commit. Even if output exists, MVP terminal DLQ policy closes the eligible job without reopening; orphan cleanup later. This is an explicit customer-protective choice that may sacrifice recoverable output.
5. Return successful Lambda result only after durable commit/no-op disposition. AWS event source mapping removes message; do not manually purge/delete before refund commit. DB failure -> throw, so message is retried. Alert on the first DLQ visible message and emit low-cardinality JobDeadLettered metric for every observed DLQ delivery (duplicates acceptable for alerting), including stale messages; persist failure disposition. Alarm on JobDeadLettered >= 1 and DLQ handler errors because promptly drained DLQ may stay at zero visible messages. Do not attach DLQ back to main queue.

User sees FAILED and e.g. "Generation failed. Your reserved credits have been returned. Try again." Only show refund amount after DB confirms RELEASED. Keep job/ledger/attempt history; remove SQS message, not database record. If original paid provider call later reports cost, record platform loss without recharging user.

### Minimal maintenance in same Worker Lambda

EventBridge every 15 minutes invokes `runMaintenance` (bounded indexed scan, no inference). Necessary even with DLQ, because messages can never have been enqueued, expire, or be acknowledged while job remains uncertain. Use conditional updates/locks and safe overlap; no network call while holding DB locks. Initial behavior:

- Old ACCEPTED jobs: resend job ID with dispatch cooldown until dispatch_deadline, only when provider enabled and generation consumption not operationally paused. Paused provider jobs that have not submitted a paid call may be failed/refunded immediately; if operator deliberately pauses consumption for deployment recovery, do not redispatch, and close expired accepted jobs. No resend terminal jobs. Conditional update of last_dispatch_at; if send/recording fails, next scan retries. No general-purpose outbox.
- Expired PROCESSING: fence old owner; PREPARED -> ACCEPTED if safe, SUBMITTING/UNKNOWN -> RECONCILING; recover existing verified S3 result where possible without inference. Record expense exposure. Reconciliation claims have their own token/lease.
- RECONCILING: use durable output/usage or documented non-generating provider lookup if available; do not resubmit. At resolution_deadline (15 minutes initially for ambiguous TTS), close FAILED/release if unresolved, retain uncertain spend. With 15-minute scans, healthy-system resolution can take approximately 15–30 minutes after ambiguity starts; not an SLA. Close overdue ACCEPTED jobs at dispatch_deadline; expired PREPARED jobs past dispatch_deadline fail/refund, while expired submitted attempts use ambiguity policy. Never silently release a still-live lease. Provider deadlines and leases must be bounded; alert if deadline missed. Late result cannot reopen/refund/charge twice.
- Reconcile verified WAV and manifest under a fresh recovery token before the original deadline. Finalize only with sufficient settlement evidence.
- Project/asset PURGE_PENDING: bounded child and object cleanup per §3.1 and §13. Retry idempotently, confirm physical removals, then erase creative inputs and retain financial tombstones. Clean unreferenced terminal attempt objects after fencing/grace; never delete retained finalized assets.
- Basic financial invariant check (e.g. daily inside scheduled branch): compare balances, ledger, credit reservations and operational S3 usage, flag unknown expenses and deletion/orphan backlog. Alert mismatches; no silent repairs. Emit successful maintenance heartbeat, detect missing runs and failed schedule/invocations. Scheduler delivery success is not proof handler succeeded.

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

Use Google Gen AI SDK (`@google/genai`) or documented REST API when SDK lacks functionality. Current official documentation describes Gemini 3.8 Flash TTS and Flash-Lite TTS, single/multi-speaker speech, and versioned endpoints; verify account availability, supported SDK version and current model IDs before enabling. Model selection and prices must be config-driven, not hardcoded from this document. Implement single-speaker speech first with prebuilt voice selection, optional style, language/model constraints, preview and download. Multi-speaker can follow if needed. Validate actual output MIME and PCM parameters; preserve the original lossless WAV as specified in §3.1. Browser MP3 conversion remains a Phase 5 evaluation. Validate output hard bounds and encoder runtime before enabling live models. Do not assume sample rate or output duration. Track input/output usage and actual cost source; if usage missing, mark estimated/unknown. Limit output bytes, text length and latency. Measure real p50/p95 and provider quotas in authorized spike.

### Gemini Voice Design (tentative)

Design a reusable custom voice from text description, store org-owned provider voice ID and optional verified preview metadata separately from the TTS artifact library, then select it for compatible TTS. Current Google docs expose a Voices endpoint and describe compatible 3.8 TTS models. Keep feature disabled until verifying creation, preview, TTS reuse, list/delete, usage billing, expiry and quota behavior. Earlier handoff cited 200 stored voices per project and one-year expiry; recheck current exact quota, billing and retention before implementation. Persist org ownership, provider ID, compatible model, expiry and lifecycle; never let one org access another org's voice. Voice creation can be billable and must target an explicit ACTIVE project and follow the same applicable reservation/attempt rules. Future voice-specific file/storage behavior must be validated before enabling; reusable voice identities are not audio artifacts. Recover known created resources without creating duplicate voices; handle resource creation without audio preview. Do not add voice cloning/replication unless explicitly scoped and consent/legal controls established.

### OpenRouter music and SFX (later)

Prior research considered Lyria music and Seed Audio SFX candidates. These are not confirmed implementation models. Verify dedicated endpoints, model IDs, account availability, output format/duration, pricing, commercial rights, sound-effect quality and request idempotency. OpenRouter has a generation metadata lookup for known IDs; it does not imply output recovery or idempotent re-submission for every endpoint. Treat as unknown until tested. Include credit purchase fee where applicable in internal provider expense and versioned estimates. Use same job engine, not independent billing logic. No alternate provider unless selected capability fails and team approves.

## 13. Asset storage and deletion

Use private S3 Standard bucket, block public access, encryption at rest (SSE-S3 initially), TLS-only bucket policy, least-privilege IAM, environment-specific bucket. Do not set expiry on retained successful assets. Temporary/uncommitted objects and incomplete multipart uploads may be cleaned with carefully scoped lifecycle rules; never apply lifecycle indiscriminately to successful attempt paths. Use tags/prefixes or database-driven cleanup, allow grace period longer than reconciliation window. Avoid orphan cleanup deleting a recoverable result. Consider versioning/backups based on retention policy; versioned deletion must also address old versions and delete markers if physical deletion is promised.

Apply §3.1. After authorization sign a short-lived GET for the original WAV. The browser fetches it directly, supports range requests and can offer feasibility-gated local MP3 conversion.

```mermaid
sequenceDiagram
  participant B as Browser
  participant A as API Lambda via Gateway
  participant D as PostgreSQL
  participant S as Private S3
  B->>A: GET asset WAV URL + JWT
  A->>D: Authorize membership + available project and active asset; read WAV key
  D-->>A: Key and verified metadata
  A->>A: Sign GET locally
  A-->>B: Short-lived URL + expiry
  B->>S: GET / Range using signed URL
  S-->>B: Original WAV bytes
```

Trash and purge follow §3.1. The Worker handles verified physical cleanup and erasure. Automatic purge is due after 15 days in the Worker milestone.

## Historical Word task map text

````text
API Lambda and Worker Lambda: tasks, services and build list
Dec 8, 2026
How to read the task maps
The two task maps show what each Lambda does and which services each task touches.
Each row is a task the Lambda performs.
Each vertical lane is a service the Lambda can talk to.
A large dot means the task writes to or sends to that service. A small dot means it only reads.
A row with no dots does its work in memory.
Blue rows are what starts the work: API Gateway for the API Lambda; the job queue, the dead-letter queue or the scheduler for the Worker Lambda. Grey rows sit outside the task list: the four checks on every API request, and the worker's startup.
API Lambda
Every request runs the four checks in order, then exactly one task.

What each task does
When | Task | What it does
Every request | Read the caller | Takes the caller's identity from the token API Gateway has already verified (in local dev, from the x-dev-user header).
Every request | Find or create user | Finds the user, or on first login creates the user with a personal org, membership and wallet. Stops suspended users.
Every request | Check org access | Confirms the user is an active member of the org named in the URL, and that the org is active.
Every request | Validate the input | Checks the body and query against the route's rules and rejects bad input before any work starts.
For the route | Profile | Returns who the caller is, whether they are an admin, and their orgs with their role in each.
For the route | Wallet | Returns the org's available and held credits, and the history of every credit movement.
For the route | Projects | Lists the org's projects with their asset counts, and creates, renames or archives a project.
For the route | Catalog | Returns the models that can be used, with their prices and limits, and the built-in voice list.
For the route | Estimate | Works out how many credits a request would hold, without saving anything.
For the route | Submit job | Holds the credits, saves the job and sends its id to the queue, then answers at once with the job id.
For the route | Job status | Returns one job or the org's job history, so the browser can poll until a job finishes.
For the route | Assets | Lists clips and designed voices, moves them between projects, marks them for deletion and signs a short-lived download link.
For the route | Admin | Lets a platform admin grant or adjust credits, add a price and switch a model on or off, recording every action.
Startup | Startup | Loads settings from SSM once when the Lambda starts, and reuses them for later requests.

Almost every task uses Postgres only, which keeps this Lambda quick.
Submit job is the only task that touches SQS, and it sends after the database commit.
Assets is the only task that involves S3, and only to sign a download link. It never moves audio.
Cognito is contacted once per user, on first login, to read their email.
There is no Provider lane. This Lambda cannot reach Gemini or OpenRouter.
How each API Lambda task works
Each task below reads as a short story in the same order: what it is, what has already happened when it runs, the steps the function runs, one worked example with its input and output, what that example shows in plain words, and what comes next. The examples use the seed data, with ids shortened (2000...0002 is Ravi's personal org).
Read the caller
What it is. The first check on every request. It turns the token that API Gateway has already verified into "who is calling". It does not touch the database.
What has already happened. The browser sent a request with its access token. API Gateway has already confirmed the token is real and not expired; a request with a bad token never reaches the Lambda.
Steps inside the function
Create a request id. It goes into every log line and every error answer.
In AWS: read the verified claims from requestContext.authorizer.jwt.claims and take iss (who issued the token) and sub (the user's id at Cognito).
Locally: read the x-dev-user header (a user id) instead. This header is refused when NODE_ENV is production.
If neither is present, answer 401 UNAUTHENTICATED and stop.
Attach the caller to the request and pass it to the next check.
Example. Ravi's browser calls GET /v1/me with a valid access token.
Input:
claims from API Gateway:
{ "iss": "https://cognito-idp.ap-southeast-2.amazonaws.com/<pool>",
  "sub": "google_ravi", "token_use": "access" }
Output:
request.caller = { issuer: "https://cognito-idp...<pool>", authSub: "google_ravi" }
request.id     = "req_8f3a..."
What happened. The Lambda now knows which Cognito account is calling. It does not yet know which user row that is.
What comes next. Find or create user.
Find or create user
What it is. Finds the user row for the caller. On a person's very first request it creates everything they need: a user, a personal org, a membership and an empty wallet.
What has already happened. The previous check worked out which Cognito account is calling.
Steps inside the function
Look up users by (issuer, auth_sub). In local mode, look up by the id from x-dev-user.
Found and is_active is false: answer 403 USER_SUSPENDED and stop.
Found and active: attach { id, orgId, email } to the request and continue.
Not found (first login): ask Cognito for the user's email, using the access token.
In one transaction insert four rows: organizations (kind PERSONAL), users, memberships (role OWNER) and credit_accounts (0 available, 0 held).
If two first requests arrive together, the unique (issuer, auth_sub) makes one insert fail. Catch that error and read the row the other request created.
Example. Priya signs in with Google for the first time and her browser calls GET /v1/me.
Input:
request.caller = { issuer: "https://cognito-idp...<pool>", authSub: "google_priya" }
users: no row for this caller
Output:
4 new rows:
  organizations  { id: A, kind: "PERSONAL", name: "priya@example.com" }
  users          { id: U, org_id: A, auth_sub: "google_priya", email: "priya@example.com" }
  memberships    { org_id: A, user_id: U, role: "OWNER" }
  credit_accounts{ org_id: A, available: 0, reserved: 0 }
request.user = { id: U, orgId: A, email: "priya@example.com" }
What happened. Priya had no account, so one was built for her in a single transaction: either all four rows exist or none do. Her wallet starts empty until an admin gives her credits.
What comes next. Check org access, if the URL names an org. Otherwise the route's own task.
Check org access
What it is. For every route under /v1/orgs/:orgId, confirms the caller may act in that org. This is what keeps one org's data away from another.
What has already happened. The user is known, and the URL names an org.
Steps inside the function
Skip this check for routes without an org in the URL (/v1/me, /v1/catalog).
Check that :orgId is a valid id. If not, answer 404 NOT_FOUND.
Read the caller's memberships row for that org, together with the org.
No row, or the membership is not active: answer 403 FORBIDDEN. The answer is the same whether or not the org exists, so it gives nothing away.
The org's is_active is false: answer 403 ORG_SUSPENDED.
Attach { id, role } of the org to the request and continue.
Example. Dev was removed from Studio Team and tries to read its balance.
Input:
GET /v1/orgs/2000...0007/credits/balance
request.user = { id: "1000...0004" }          (Dev)
memberships: (2000...0007, 1000...0004) has is_active = false
Output:
403
{ "error": { "code": "FORBIDDEN",
             "message": "You don't have access to this organization.",
             "request_id": "req_41bc..." } }
What happened. Dev's membership row still exists but is switched off, so he is treated exactly like a stranger. The request stops here and the Wallet task never runs.
What comes next. When the check passes: Validate the input.
Validate the input
What it is. Checks the URL parameters, the query and the body against the rules of the route before any work starts. Each route declares its rules as a Zod schema.
What has already happened. The caller is known and allowed into the org.
Steps inside the function
Find the schemas the route declared for its parameters, query and body.
Parse each part. Fields the schema does not know are rejected.
On failure answer 400 VALIDATION_FAILED, with a message that names the field.
On success replace the raw input with the parsed, typed values, so later code never sees unchecked data.
For routes that create something, require the Idempotency-Key header.
Example. Someone tries to create a project with an empty name.
Input:
POST /v1/orgs/2000...0002/projects
{ "name": "" }
Output:
400
{ "error": { "code": "VALIDATION_FAILED",
             "message": "name: must be between 1 and 200 characters",
             "request_id": "req_77d0..." } }
What happened. The empty name was caught before any database work. Nothing was written.
What comes next. When the input is fine: the route's own task, working only with checked values.
Profile
What it is. GET /v1/me. Tells the frontend who is signed in, whether they are an admin, and which orgs they can switch between.
What has already happened. The user check has passed. There is no org in this URL, so the org check is skipped. This is normally the first call the app makes after sign-in.
Steps inside the function
Take the user from the request (found by the earlier check).
Read platform_admins for this user to fill is_admin.
Read the user's active memberships, each with its org's name and kind.
Put the personal org first, then the teams.
Return the user and the list of orgs.
Example. Ravi opens the app. He has his personal org and owns Studio Team.
Input:
GET /v1/me
Output:
200
{ "user": { "id": "1000...0002", "email": "ravi@example.com", "is_admin": false },
  "organizations": [
    { "id": "2000...0002", "name": "ravi personal", "kind": "PERSONAL", "role": "OWNER" },
    { "id": "2000...0007", "name": "Studio Team",   "kind": "TEAM",     "role": "OWNER" } ] }
What happened. Ravi got his identity and his two orgs. The frontend can now show the org switcher, and it hides the admin menu because is_admin is false.
What comes next. The frontend picks an org and uses its id in every other call.
Wallet
What it is. Two read-only routes: the org's current balance, and the list of every credit movement.
What has already happened. All four checks passed, so the caller is an active member of this org.
Steps inside the function
Balance (GET credits/balance)
Read the org's credit_accounts row.
Return available and reserved as strings.
Ledger (GET credits/ledger)
Read credit_ledger rows for the org, newest first, starting below the cursor id if one was sent.
Read one row more than limit. If it exists, there is another page: return its position as next_cursor.
Return the rows. Deltas are strings; job_id is filled for holds, charges and refunds.
Example. Ravi opens the Credits page.
Input:
GET /v1/orgs/2000...0002/credits/balance
Output:
200
{ "available": "70", "reserved": "8" }
What happened. Ravi has 70 credits he can spend. Another 8 are held by two unfinished jobs and will be charged or returned when those jobs end.
What comes next. Nothing. It is a read.
Projects
What it is. Lists the org's projects and lets a member create, rename or archive one.
What has already happened. All four checks passed and the body is valid.
Steps inside the function
List (GET projects)
Read all projects of the org, archived ones included.
Count the active clips in each project, and the clips in no project.
Return the projects with asset_count, plus unfiled_count.
Create (POST projects)
Insert a row with the org, the name and the caller as created_by.
If the database refuses because an active project already has that name, answer 409 PROJECT_NAME_TAKEN.
Rename or archive (PATCH projects/:projectId)
Update name and/or is_archived where both the id and the org match.
No row changed: answer 404 NOT_FOUND. Name clash: 409 PROJECT_NAME_TAKEN.
Example. Ravi creates a project called "Teaser" in his personal org.
Input:
POST /v1/orgs/2000...0002/projects
Idempotency-Key: 6b1e...
{ "name": "Teaser" }
Output:
201
{ "id": "3000...0005", "name": "Teaser", "description": null,
  "is_archived": false, "asset_count": 0 }
What happened. A new, empty project exists in Ravi's org. Had he already had an active project called "Teaser", the database would have refused and he would have seen "A project with this name already exists."
What comes next. New jobs and clips can be filed under the project.
Catalog
What it is. Tells the frontend which models exist, what they cost and what their limits are, and lists the built-in voices.
What has already happened. Only the user check has run. The catalog is the same for every org, so there is no org in the URL.
Steps inside the function
Models (GET /v1/catalog)
Read every pricing rule, each with its newest price version.
Add the display name, summary and limits of each model from the catalog file in the code.
Group the models by service. A service is enabled if at least one of its models is switched on.
Return the list. Our own provider cost is never included.
Voices (GET /v1/catalog/voices)
Return the built-in voices from the catalog file, each with the link to its pre-made sample.
Designed voices are not here. They are assets, listed by the Assets task.
Example. The Speak page loads and needs the model picker.
Input:
GET /v1/catalog
Output:
200
{ "services": [
    { "service": "tts", "enabled": true, "models": [
        { "id": "mock-tts", "label": "Mock TTS", "summary": "Test voice model",
          "billing_unit": "PER_OUTPUT_MINUTE", "credits_per_unit": "5",
          "limits": { "max_chars": 20000, "max_turns": 200, "max_speakers": 4 } } ] },
    { "service": "sfx", "enabled": true, "models": [ ... ] } ] }
What happened. The page learned that TTS is available with one model at 5 credits per minute, and what its limits are. No price or limit is hard-coded in the frontend.
What comes next. The user writes a script, and the page asks for an Estimate.
Estimate
What it is. POST estimates. Works out how many credits a request would hold, so the user sees the price before pressing Generate. It saves nothing.
What has already happened. The user has typed a script and picked a model. The page asks the price before it enables the Generate button.
Steps inside the function
Find the pricing rule for (service, model). If it is switched off, answer 409 MODEL_DISABLED.
Clean up the input (trim, normalize spaces) and check it against the model's limits.
TTS, SFX and BGM: count the input tokens of what the user typed (the script, or the description of the sound). The user never gives a duration.
Estimated length = tokens x the model's output_ms_per_input_token: 550 ms for TTS, 800 ms for SFX and BGM. Each model keeps its own value.
Credits = estimated length x credits_per_unit / 60,000, rounded up. Voice Design: the flat price.
Return the credits and the estimated length. maximum_credits is the same number, because the final charge can never be more than the hold.
Example. A 100-token script, TTS at 5 credits per minute.
Input:
POST /v1/orgs/2000...0002/estimates
{ "service": "tts", "model": "mock-tts",
  "input": { "speakers": [{ "name": "Maya", "voice_id": "kore" }],
             "turns": [{ "speaker": "Maya", "text": "..." }] } }
Output:
200
{ "estimated_credits": "5", "maximum_credits": "5", "estimated_output_ms": 55000 }
 
  100 tokens x 550 ms = 55,000 ms
  55,000 x 5 / 60,000 = 4.58  ->  rounded up to 5
What happened. The script should make about 55 seconds of audio. That works out to 4.58 credits, rounded up to 5. Nothing was saved and nothing was held.
What comes next. If the user presses Generate, the page sends Submit job with max_authorized_credits set to this 5.
Note: How tokens are counted is still open. It must be the same function here and in Submit job. For SFX and BGM the hold is also the most that can be charged, so a short description that produces a long clip costs the platform the difference.
Submit job
What it is. POST jobs. Accepts a generation request: holds the credits, saves the job and tells the queue. It answers in well under a second; the audio is made later by the worker. An org can have up to 4 jobs active at once.
What has already happened. The user saw the estimate of 5 credits and pressed Generate. The page made a fresh Idempotency-Key for this one click.
Steps inside the function
Clean up the input and compute the request hash (org, service, model, project, input).
Look for a job with the same (org, user, Idempotency-Key). Same hash: return that job again, charging nothing. Different hash: answer 409 IDEMPOTENCY_CONFLICT.
Find the pricing rule and its newest version. Switched off: 409 MODEL_DISABLED.
If a speaker uses a designed voice, check it is an active voice asset of this org. If not: 400 VALIDATION_FAILED.
If a project is given, check it belongs to this org and is not archived.
Work out the hold exactly as Estimate does. If it is more than max_authorized_credits: 409 AUTHORIZATION_TOO_LOW (the price changed since the estimate).
Start a transaction. Take the credits with one update that only succeeds if available is high enough. No row changed: 402 INSUFFICIENT_CREDITS.
Insert the job as ACCEPTED with dispatch_deadline = now + 30 minutes. If the org already has 4 active jobs, a database trigger refuses the insert: roll back and answer 409 ACTIVE_JOB_LIMIT_REACHED. Nothing is held.
Insert the RESERVE row in the ledger, with operation_key = reserve:<job id>. Commit.
After the commit, send the job id to the queue. If that works, set last_dispatch_at. If it fails, still answer normally: the scheduler will send it.
Answer 202 with the job id.
Example. An org with 70 credits available, none held and fewer than 4 running jobs submits the 100-token script.
Input:
POST /v1/orgs/2000...0002/jobs
Idempotency-Key: 9c2f...
{ "service": "tts", "model": "mock-tts", "project_id": "3000...0001",
  "input": { "speakers": [...], "turns": [...] },
  "max_authorized_credits": "5" }
Output:
202
{ "job_id": "5000...0015", "status": "ACCEPTED", "reserved_credits": "5" }
 
  credit_accounts : 70 / 0   ->   65 / 5
  credit_ledger   : + RESERVE  available -5, reserved +5, key "reserve:5000...0015"
  jobs            : + row ACCEPTED, pricing version 2, deadline now + 30 min
  SQS             : message { "job_id": "5000...0015" }
What happened. 5 credits moved from available to held, the job was saved as ACCEPTED, and its id went onto the queue. The user got an answer straight away. No audio exists yet.
What comes next. The queue hands the id to the worker ("Claim the job"). The page starts polling Job status.
Note: Your plan also limits an org to 2 unknown jobs at a time. That check belongs before the transaction; its error code is not chosen yet.
Job status
What it is. GET jobs and GET jobs/:jobId. The frontend calls this every few seconds while a job runs, and for the history list.
What has already happened. A job was submitted earlier, and the page asks about it every few seconds.
Steps inside the function
One job
Read the job where both the id and the org match. Nothing found: 404 NOT_FOUND (also when it belongs to another org).
Read the model name from its pricing rule, and the id of its asset if it has one.
Build the short summary and the voices list from the saved input.
Return the job. safe_error_code goes out as error_code; internal_error_code never leaves the server.
List
Read the org's jobs, newest first, filtered by status and project_id if given.
Page with a cursor made of (created_at, id), never with page numbers.
Example. The browser polls a job that the provider refused.
Input:
GET /v1/orgs/2000...0002/jobs/5000...0003
Output:
200
{ "id": "5000...0003", "service": "tts", "model": "mock-tts", "status": "FAILED",
  "project_id": "3000...0001", "summary": "Speaker 1: Seed line for job 3.",
  "voices": [{ "speaker": "Speaker 1", "voice_id": "kore", "voice_kind": "builtin" }],
  "reserved_credits": "3", "charged_credits": null,
  "error_code": "GENERATION_FAILED", "asset_id": null,
  "created_at": "...", "finished_at": "..." }
What happened. The provider refused this job. charged_credits is empty because nothing was charged: the 3 held credits went back. The user sees "Generation failed. Your credits were returned."; our internal reason is not shown.
What comes next. The page stops polling. The user can try again, which is a new job.
Assets
What it is. The library. Lists clips and designed voices, gives a short-lived link to play or download one, moves a clip to another project, and marks an asset for deletion.
What has already happened. A finished job left a clip in the library, and Ravi presses Play on it.
Steps inside the function
List (GET assets)
Read the org's assets of the asked media_type (clips by default), leaving out deleted ones.
Filter by project (none means no project), by service and by the search text.
Take length, voices and voice name from details; take the service and summary from the job.
Download link (GET assets/:assetId/url)
Read the asset in this org. It must be ACTIVE, otherwise 404 NOT_FOUND.
Sign a link to its file that works for a few minutes. Signing is a calculation; S3 is not called.
Return the link and when it expires.
Move (PATCH assets/:assetId)
Check the target project is in this org and not archived.
Update project_id on the asset (null means no project).
Delete (DELETE assets/:assetId)
Change the asset from ACTIVE to DELETION_PENDING and set deletion_requested_at.
If it is already pending, give the same answer. The worker removes the file later.
Example. Ravi presses Play on a clip.
Input:
GET /v1/orgs/2000...0002/assets/7000...0001/url
Output:
200
{ "url": "https://<bucket>.s3.ap-southeast-2.amazonaws.com/org/2000...0002/jobs/
          5000...0001/attempts/6000...0001/audio.wav?X-Amz-Signature=...",
  "expires_at": "2026-12-08T17:55:00Z" }
What happened. The API confirmed the clip belongs to Ravi's org and is not deleted, then produced a private link that works for a few minutes. The browser fetches the audio straight from S3; the audio never passes through the Lambda.
What comes next. When the link expires, the page asks for a new one.
Admin
What it is. Actions only a platform admin may take: give or correct credits, add a price, switch a model on or off. Every action is recorded.
What has already happened. Meena signed up and has 0 credits, so she cannot generate anything. Asha, a platform admin, gives her some.
Steps inside the function
Every action
Read platform_admins for the caller. Not an active admin: 403 FORBIDDEN.
Require a reason.
Do the change and write the admin_audit row in the same transaction.
Grant or adjust credits
Require an Idempotency-Key.
Update the wallet's available by the amount. An adjustment may be negative; the database refuses a balance below zero.
Insert a GRANT or ADJUST row in the ledger with operation_key = grant:<key>, the admin as actor and a reason code.
If the same key arrives again, the unique operation_key refuses the second row: return the first result.
New price
Read the rule's highest version and insert the next one. Old versions are never edited.
For a service priced per minute (TTS, SFX, BGM) the new version must include the ms-per-token value.
Switch a model on or off
Update enabled on the pricing rule.
Example. Asha gives Meena's personal org 50 credits.
Input:
POST (admin route, path not decided yet)
Idempotency-Key: 4d7a...
{ "org_id": "2000...0003", "amount": "50", "reason_code": "BETA_GRANT",
  "reason": "Welcome credits" }
Output:
200
{ "available": "50", "reserved": "0" }
 
  credit_accounts : 0 / 0   ->   50 / 0
  credit_ledger   : + GRANT  available +50, actor ADMIN (Asha), key "grant:4d7a..."
  admin_audit     : + CREDIT_GRANT, target organization 2000...0003
What happened. Meena's org now has 50 credits. The grant is recorded in two places on purpose: the ledger holds the money movement, and the audit log holds who did it and why.
What comes next. Meena can submit jobs.
Note: The admin routes are not in the API contract yet, so paths and shapes may change.
Startup
What it is. Runs once when AWS starts a new copy of the Lambda, not on every request. It loads the settings and builds everything the requests share.
What has already happened. No copy of the API Lambda was running, so AWS has to start one. This is called a cold start.
Steps inside the function
Read the plain settings from environment variables.
Read the secret settings (the database address) from SSM.
Check all of them with a Zod schema. If one is missing or wrong, stop at once with a clear error.
Create the database connection (one connection per copy), the queue sender and the link signer.
Build the Express app and keep it in memory. Later requests on this copy reuse it.
Locally the same code reads backend/.env, with no SSM.
Example. AWS starts a fresh copy of the API Lambda for the first request of the morning.
Input:
environment: NODE_ENV=production, CONFIG_PATH=/film-assets/prod/api
SSM        : /film-assets/prod/api/DATABASE_URL = postgres://...
Output:
ready: { db, queue, signer, app }      (kept for later requests)
 
If DATABASE_URL is missing:
the Lambda fails to start, with "DATABASE_URL: Required" in the log.
What happened. The settings were loaded and checked once, and the database connection is open. The first request waits for this; the ones after it do not.
What comes next. The four checks run for the request that was waiting.
Database columns the API Lambda reads and writes
These tables open up the Postgres lane of the diagram. For every task with a Postgres dot, they list the tables and columns that task uses.
The code is not written yet, so this is the plan the queries should follow. It is worked out from the four migrations (0001 to 0004) and API contract v0, and every column name here was checked against a database built from them.
Reads are the columns used to find a row or sent back to the caller. Writes are the columns the code sets.
"New row" is an insert. "Update" changes a row that already exists.
id, created_at, updated_at and other defaults fill themselves, so they are not listed under Writes.
Tasks with no Postgres dot are left out: Read the caller, Validate the input and Startup.
Every request, in order
Task | Reads | Writes
Find or create user
Looks the user up on every request. Writes only on first login, four rows in one transaction. | users: issuer, auth_sub, id, org_id, email, is_active | organizations (new row): kind, name
users (new row): org_id, issuer, auth_sub, email
memberships (new row): org_id, user_id, role
credit_accounts (new row): org_id
Check org access
Routes under /v1/orgs/:orgId only. | memberships: org_id, user_id, role, is_active
organizations: id, is_active | Nothing

Then one task for the route
Task | Reads | Writes
Profile
GET /v1/me. The user id and email come from the user check. | platform_admins: user_id, is_active
memberships: user_id, org_id, role, is_active
organizations: id, name, kind, is_active | Nothing
Wallet: balance
GET credits/balance | credit_accounts: org_id, available, reserved | Nothing
Wallet: ledger
GET credits/ledger | credit_ledger: org_id, id, kind, available_delta, reserved_delta, job_id, reason_code, created_at | Nothing
Projects: list
GET projects, with the asset count per project and the unfiled count. | projects: id, org_id, name, description, is_archived, created_at
assets: org_id, project_id, deletion_status | Nothing
Projects: create
POST projects | Nothing | projects (new row): org_id, name, created_by
Projects: rename or archive
PATCH projects/:projectId | projects: id, org_id | projects (update): name, is_archived
Catalog
GET /v1/catalog. Each model with its newest price. | pricing_rules: id, service, model, billing_unit, enabled
pricing_rule_ledger: pricing_rule_id, version, credits_per_unit | Nothing
Estimate
POST estimates. Works the price out; saves nothing. | pricing_rules: id, service, model, billing_unit, enabled
pricing_rule_ledger: pricing_rule_id, version, credits_per_unit, output_ms_per_input_token | Nothing
Submit job
POST jobs. One transaction holds the credits and saves the job; the queue message goes out after the commit. Reads assets only when a speaker uses a designed voice. | jobs: org_id, requested_by, idempotency_key, request_hash, id, status, reserved_credits
pricing_rules: id, service, model, billing_unit, enabled
pricing_rule_ledger: pricing_rule_id, version, credits_per_unit, output_ms_per_input_token
projects: id, org_id, is_archived
assets: id, org_id, media_type, deletion_status
credit_accounts: org_id, available | jobs (new row): org_id, project_id, requested_by, service, normalized_input, request_hash, idempotency_key, pricing_rule_id, pricing_version, reserved_credits, max_authorized_credits, billing_details, dispatch_deadline
credit_accounts (update): available, reserved
credit_ledger (new row): org_id, job_id, kind, available_delta, reserved_delta, operation_key, actor_type, actor_user_id
jobs (update, after the queue send): last_dispatch_at
Job status
GET jobs and GET jobs/:jobId. Never returns internal_error_code. | jobs: id, org_id, service, status, project_id, normalized_input, pricing_rule_id, reserved_credits, charged_credits, safe_error_code, created_at, finished_at
pricing_rules: id, model
assets: job_id, id | Nothing
Assets: list
GET assets. Clips by default, designed voices with media_type=voice. Length, voices and voice name come from details; the summary comes from the job. | assets: id, org_id, job_id, project_id, media_type, mime_type, details, deletion_status, created_at
jobs: id, service, normalized_input | Nothing
Assets: download link
GET assets/:assetId/url. Signs a link; does not call S3. Works for a clip and for a voice sample. | assets: id, org_id, s3_key, deletion_status | Nothing
Assets: move
PATCH assets/:assetId | assets: id, org_id, deletion_status
projects: id, org_id, is_archived | assets (update): project_id
Assets: delete
DELETE assets/:assetId. Marks it only; the worker removes the file and, for a voice, the copy at the provider. | assets: id, org_id, deletion_status | assets (update): deletion_status, deletion_requested_at
Admin: every action
Checks the caller is an admin, then records the action. | platform_admins: user_id, is_active | admin_audit (new row): actor_user_id, action, target_type, target_id, reason, correlation_id, details
Admin: grant or adjust credits
One transaction | credit_accounts: org_id, available | credit_accounts (update): available
credit_ledger (new row): org_id, kind, available_delta, reserved_delta, operation_key, actor_type, actor_user_id, reason_code
Admin: new price
Adds a version; never edits an old one. | pricing_rules: id, service
pricing_rule_ledger: pricing_rule_id, version | pricing_rule_ledger (new row): pricing_rule_id, version, credits_per_unit, output_ms_per_input_token, provider_cost_micro_usd_per_unit, reason, created_by
Admin: switch a model on or off | pricing_rules: id | pricing_rules (update): enabled

Model labels, summaries, limits and the built-in voice list are not in the database. Catalog reads them from a file in the code. Designed voices are in the database, as assets, and are listed by "Assets: list".
Submit job does not count the org's running jobs itself. The trigger jobs_max_active_per_org refuses a fifth active job, and it takes a per-org lock first, so two requests arriving together cannot both slip through.
The Admin routes are not in API contract v0 yet, so their rows are the least settled.
Worker Lambda
One of three triggers starts the worker, and each trigger runs its own group of tasks.

What each task does
When | Task | What it does
Job queue | Claim the job | Takes ownership of a waiting job with a token and a 180-second lease and opens an attempt, so a duplicate message does nothing.
Job queue | Authorize the call | Checks the model is still switched on and the month's budget can cover the cost, then holds that cost.
Job queue | Call the provider | Sends the request to the model's provider (Gemini or OpenRouter) exactly once and waits for the audio.
Job queue | Store the audio | Saves the output file (a clip, or a voice's sample) and a small receipt (size, checksum, length, usage) to S3.
Job queue | Finish the job | Records the asset (a clip or a voice), charges the real credits, returns the unused ones and marks the job COMPLETED.
Job queue | Or fail and refund | When the provider refuses, marks the job FAILED and returns all the held credits.
Job queue | Or mark as unknown | When the call times out, marks the job RECONCILING and keeps the credits held until it is settled.
Dead-letter queue | Look at the job | Checks whether a job that failed 5 deliveries is already finished or still held by a live worker; if so, leaves it alone.
Dead-letter queue | Fail and refund | Otherwise (never started, worker gone, or unknown) marks the job FAILED and returns its credits, once.
Scheduler | Resend waiting jobs | Sends the ids of jobs still waiting to the queue again, in case the first message was lost.
Scheduler | Close overdue jobs | Fails and refunds jobs that no worker started within 30 minutes.
Scheduler | Expired leases | Handles jobs whose worker went silent: back to waiting if the provider was not called, unknown if it may have been.
Scheduler | Settle unknown jobs | Finishes unknown jobs from the files saved in S3, or fails and refunds them after 15 minutes.
Scheduler | Delete files | Removes deleted assets from S3 and, for a voice, from the provider, then marks them deleted.
Scheduler | Check balances | Confirms every wallet equals the sum of its ledger rows, and raises an alarm if one does not.
Startup | Startup | Loads settings and the provider keys from SSM once when the Lambda starts.

From the job queue: five steps in order. The last three rows of the group are the three possible endings: finish, fail and refund, or mark as unknown.
From the dead-letter queue: look at the job, then fail and refund it unless it is already done or still running.
From the scheduler: six independent checks, each handling one kind of stuck work.
The Provider lane has two dots. "Call the provider" is the only task that generates anything, so the only one that spends provider money; the provider is Gemini or OpenRouter, set per model. "Delete files" only removes a deleted voice from the provider.
How each Worker Lambda task works
The worker is one function with three modes. For each event it first looks at where the event came from: the main queue runs a job (the first seven tasks), the dead-letter queue runs the next two, and the scheduler runs the six checks.
Claim the job
What it is. The first step when the queue delivers a job id. It makes this run the only owner of the job, so a second delivery of the same message does nothing.
What has already happened. The API saved the job as ACCEPTED, held 6 credits and put the job id on the queue. The queue has just handed that message to this worker run.
Steps inside the function
Confirm the event came from the main queue, then read the job id from the message.
Start a transaction. Change the job from ACCEPTED to PROCESSING with one update that only matches a job still ACCEPTED and inside its 30-minute limit.
No row changed: the job is finished, already claimed or too old. Stop and finish normally, so the message is deleted.
In the same update set a new random execution_token and lease_expires_at = now + 180 seconds.
Insert a job_attempts row (phase PREPARED) and point the job's current_attempt_id at it. Commit.
Keep the token in memory. Every later write by this run must include it.
Example. The queue delivers Ravi's waiting job.
Input:
SQS message: { "job_id": "5000...0007" }
jobs 5000...0007: status ACCEPTED, execution_token null
Output:
jobs 5000...0007 : status PROCESSING, execution_token "9000...0007",
                   lease_expires_at now + 180 s, current_attempt_id 6000...0007
job_attempts     : + row 6000...0007, phase PREPARED
in memory        : { job, attemptId: "6000...0007", token: "9000...0007" }
What happened. This run is now the job's only owner, for 180 seconds. If the queue delivers the same message again, the second run will find the job is no longer ACCEPTED and stop.
What comes next. Authorize the call.
Authorize the call
What it is. The last check before money is spent. It confirms the model is still allowed and that this month's budget can pay for the call, and it records that a call is about to go out.
What has already happened. This run owns the job. The provider has not been called.
Steps inside the function
In one short transaction, re-check that this run still owns the job (same token, lease not run out).
Read the pricing rule. If the model was switched off, or live generation is switched off, go to "Or fail and refund".
Work out the estimated cost to us: estimated length x provider cost per minute / 60,000, or the flat cost per item.
Add that cost to the month's reserved_micro_usd with one update that only succeeds if committed + reserved + this cost stays within the limit. No row changed: go to "Or fail and refund".
Set the attempt to SUBMITTING with the estimated cost, cost_status EXPOSED, the budget month and the time.
For each designed voice in the input, read its asset and swap our id for the provider's id from details.
Commit before calling the provider. From this moment a crash means "a call may have gone out".
Example. Ravi's job expects 66,000 ms of audio; the provider costs us 10,000 micro-USD per minute.
Input:
job 5000...0007 : estimated_output_ms 66000, pricing version 2
platform_budgets 2026-12 : limit 5,000,000  committed 89,834  reserved 15,583
Output:
estimated cost = 66,000 x 10,000 / 60,000 = 11,000 micro-USD
check: 89,834 + 15,583 + 11,000 = 116,417  <=  5,000,000   ok
 
platform_budgets 2026-12 : reserved 15,583 -> 26,583
job_attempts 6000...0007 : phase SUBMITTING, estimated_cost 11000,
                           cost_status EXPOSED, exposure 11000, submitted_at now
What happened. The budget can easily cover the call, so 11,000 micro-USD was set aside and the attempt was marked as "call going out". This is saved before the call on purpose: if the worker dies from here on, we know a call may have been made.
What comes next. Call the provider.
Call the provider
What it is. The one place where audio is generated and money is spent. It runs exactly once per job.
What has already happened. The budget is held and the attempt says SUBMITTING.
Steps inside the function
Pick the adapter named by the rule's provider: mock, Gemini or OpenRouter.
Build the provider's request from the saved input. Automatic retries in the provider's library are switched off.
Call once, with a time limit shorter than the worker's own 150 seconds, so there is time left to save the result.
Audio and usage come back: go on to "Store the audio".
The provider clearly refuses (bad input, quota not billed, bad key): go to "Or fail and refund".
No answer in time, a server error or a dropped connection: go to "Or mark as unknown".
Never call a second time, whatever happened.
Example. The mock provider answers for a two-speaker script.
Input:
adapter: mock
{ "model": "mock-tts",
  "speakers": [{ "name": "Maya", "voice": "kore" },
               { "name": "Narrator", "voice": "mock-voice-0001" }],
  "turns": [{ "speaker": "Maya", "text": "..." }, ...] }
Output:
{ "audio": <wav bytes>, "mime_type": "audio/wav", "duration_ms": 70000,
  "provider_request_id": "mock-req-2",
  "usage": { "input_tokens": 100, "output_ms": 70000 } }
What happened. The provider returned 70 seconds of audio and its usage numbers. Nothing is saved yet: the audio exists only in the worker's memory.
What comes next. Store the audio.
Store the audio
What it is. Saves what the provider returned before anything is recorded in the database. If the worker dies after this step, the job can still be finished from these files.
What has already happened. The audio is in the worker's memory only. A crash at this point would lose it.
Steps inside the function
Measure the result: size in bytes, SHA-256 checksum, length in ms.
Build the file's path from the org, job and attempt ids, so a path can never collide with another job's.
Write the audio file to S3 (a voice's sample is written the same way), refusing to overwrite an existing file.
Write a small manifest.json next to it: the ids, checksum, type, size, length, provider reference and usage. This is the receipt.
If S3 cannot be written after a short retry (S3 writes are free to repeat), go to "Or mark as unknown".
Example. The 70-second clip from the previous step is saved.
Input:
audio: <wav bytes>, 70,000 ms, 3,360,000 bytes
org 2000...0002, job 5000...0002, attempt 6000...0002
Output:
S3: org/2000...0002/jobs/5000...0002/attempts/6000...0002/audio.wav
S3: org/2000...0002/jobs/5000...0002/attempts/6000...0002/manifest.json
    { "job_id": "5000...0002", "attempt_id": "6000...0002",
      "checksum_sha256": "ab41...", "mime_type": "audio/wav",
      "bytes": 3360000, "duration_ms": 70000,
      "provider_request_id": "mock-req-2", "usage": { ... } }
What happened. The clip and its receipt are safely in S3. The database still says the job is processing.
What comes next. Finish the job.
Finish the job
What it is. The successful ending. In one transaction it records the asset, charges what the audio really cost in credits and gives the rest back.
What has already happened. The audio and its receipt are in S3. The job still holds 8 credits, and the budget still holds the estimated cost.
Steps inside the function
Start a transaction and lock the job, matching the id, status PROCESSING and this run's token. No row: another run took over, so stop. The saved files let it be settled later.
Charge = real length x credits_per_unit / 60,000, rounded up, using the price version saved on the job. Never more than the hold. Per-item services charge the flat price.
Set the attempt to SUCCEEDED, with the provider reference, the file paths, usage, the real cost, cost_status CONFIRMED and exposure 0.
Budget: take the held cost out of reserved_micro_usd and add the real cost to committed_micro_usd.
Insert the asset: type, file path, size, checksum, and details (length, voices; for a voice, the provider's id and name).
Set the job to COMPLETED with charged_credits, the billed length and finished_at, and clear the token and lease.
Wallet: take the whole hold out of reserved and put the unused part back into available. Insert the SETTLE row, key settle:<job id>.
Commit and finish normally, so the message is deleted.
Example. A job held 8 credits at the old price of 4 per minute. The audio came out at 90 seconds.
Input:
job 5000...0001 : reserved_credits 8, pricing version 1 (4 credits / min)
result          : duration_ms 90000, real cost 12,000 micro-USD (held 14,667)
Output:
charge = 90,000 x 4 / 60,000 = 6   (hold was 8, so 2 go back)
 
jobs            : COMPLETED, charged_credits 6, billed_output_ms 90000
job_attempts    : SUCCEEDED, actual_cost 12000, cost_status CONFIRMED, exposure 0
platform_budgets: reserved -14,667   committed +12,000
assets          : + 7000...0001, media_type audio, details { duration_ms: 90000, voices: [...] }
credit_accounts : reserved -8, available +2
credit_ledger   : + SETTLE  available +2, reserved -8, key "settle:5000...0001"
What happened. The audio came out shorter than estimated, so only 6 of the 8 held credits were charged and 2 went back. In the budget, our real cost (12,000) replaced the estimate (14,667). The clip now appears in the library.
What comes next. The worker finishes normally, so the message is deleted. The page's next poll shows COMPLETED with an asset_id.
Or fail and refund
What it is. The ending when the job clearly did not work and nothing was billed: the provider refused, or the call was never allowed. All the held credits go back.
What has already happened. The call was authorized and made, and the provider said no.
Steps inside the function
Start a transaction and lock the job with this run's token, as in "Finish the job".
Set the attempt to REJECTED with a failure_code, cost_status NOT_BILLABLE and exposure 0. If the refusal came before any call was authorized, the attempt stays PREPARED.
Budget: take the held cost out of reserved_micro_usd.
Set the job to FAILED with safe_error_code GENERATION_FAILED (shown to the user), an internal code for us, and finished_at. Clear the token and lease.
Wallet: move the whole hold from reserved back to available. Insert the RELEASE row, key release:<job id>.
Commit and finish normally. The job failed, but the worker did its work, so the message is deleted.
Example. The provider refuses a script. The job was holding 3 credits.
Input:
job 5000...0003 : reserved_credits 3
provider        : refused, not billed
Output:
jobs            : FAILED, safe_error_code GENERATION_FAILED,
                  internal_error_code PROVIDER_REJECTED
job_attempts    : REJECTED, failure_code PROVIDER_REJECTED, cost_status NOT_BILLABLE
platform_budgets: reserved -(held cost)
credit_accounts : reserved -3, available +3
credit_ledger   : + RELEASE  available +3, reserved -3, key "release:5000...0003"
What happened. The provider billed nothing, so the held budget was released and the user got all 3 credits back. For the user the job has failed. For the queue the message was handled properly.
What comes next. The message is deleted. The user sees the failure on the next poll and can try again as a new job.
Or mark as unknown
What it is. The ending when the worker cannot tell what happened: the call timed out, or the result could not be saved. Nothing is charged and nothing is refunded yet.
What has already happened. The call went out, and no answer came back within the time limit.
Steps inside the function
Start a transaction and lock the job with this run's token.
Set the attempt to UNKNOWN with cost_status UNKNOWN and a failure_code such as PROVIDER_TIMEOUT. The held cost stays held.
Set the job to RECONCILING with resolution_deadline = now + 15 minutes, and clear the token and lease.
Leave the wallet and the ledger alone: the credits stay held.
Commit and finish normally. The scheduler settles the job later; the provider is not called again.
Example. The provider does not answer within the time limit. The job holds 2 credits.
Input:
job 5000...0006 : reserved_credits 2, status PROCESSING
provider        : no answer in time
Output:
jobs         : RECONCILING, resolution_deadline now + 15 min,
               internal_error_code PROVIDER_TIMEOUT
job_attempts : UNKNOWN, cost_status UNKNOWN, exposure unchanged
credit_accounts, credit_ledger : unchanged (2 credits still held)
What happened. Nobody knows whether audio was made or billed. So the job is parked: the 2 credits stay held, the cost stays held, and a 15-minute clock starts.
What comes next. The scheduler's "Settle unknown jobs" check decides how it ends.
Note: Open decision: you suggested failing and refunding at once when the worker itself sees the timeout. This page still describes your plan as written; say the word and I will change it.
Look at the job
What it is. The first step when the dead-letter queue delivers a message. A message here only means "the worker failed on this 5 times", so the job has to be looked at before anything is done.
What has already happened. The worker failed on this message 5 times, which takes about 75 minutes. In the meantime the scheduler closed the job at its 30-minute limit.
Steps inside the function
Confirm the event came from the dead-letter queue, by the queue's address and not by anything in the message.
Read the job id from the message and read the job, with its current attempt.
Completed or failed already: do nothing and finish normally.
Processing and its lease has not run out: do nothing and finish normally. The run that has it will finish it.
Anything else (still accepted, processing with an expired lease, or unknown): go to "Fail and refund".
Write a log line for the dead letter either way. The alarm on this queue is separate.
Example. A dead-letter message arrives for a job the scheduler already closed.
Input:
dead-letter message: { "job_id": "5000...0013" }
jobs 5000...0013: status FAILED
Output:
nothing changes
the run finishes normally, so the message is deleted
What happened. The job was already failed and refunded, so the dead-letter run changed nothing. With your settings this is the usual case.
What comes next. The message is deleted. The alarm has still told the operator that a message reached the dead-letter queue.
Fail and refund
What it is. Closes a job that reached the dead-letter queue with nobody looking after it. It never calls the provider and never runs the job again.
What has already happened. A message reached the dead-letter queue, and "Look at the job" found a job nobody is looking after. In this example the scheduler, which would normally have closed it, was not running.
Steps inside the function
Start a transaction. Set the job to FAILED with one update that only matches a job still accepted, processing with an expired lease, or unknown. Clear the token so a late worker cannot write.
No row changed: something else settled it in the meantime. Stop and finish normally.
If the job has an attempt whose call may have gone out, keep its cost as UNKNOWN and move the held cost from reserved_micro_usd to committed_micro_usd. If no call was made, there is no cost.
Set safe_error_code GENERATION_FAILED and internal_error_code DLQ_EXHAUSTED.
Wallet: move the whole hold back to available. Insert the RELEASE row with key release:<job id>; the key is unique, so a repeat cannot refund twice.
Commit, then finish normally. If the database fails, raise an error instead, so the message stays and is tried again.
Example. The scheduler is out of order. A job that never started reaches the dead-letter queue, still holding 2 credits.
Input:
dead-letter message: { "job_id": "5000...0016" }
jobs 5000...0016: status ACCEPTED, reserved_credits 2, no attempt
Output:
jobs            : FAILED, safe_error_code GENERATION_FAILED,
                  internal_error_code DLQ_EXHAUSTED
credit_accounts : reserved -2, available +2
credit_ledger   : + RELEASE  available +2, reserved -2, key "release:5000...0016"
What happened. The dead-letter run acted as the backup: the job was failed and the 2 credits returned. No provider call was ever made for this job, so there is no cost to record.
What comes next. The message is deleted. The user can submit again.
Resend waiting jobs
What it is. A scheduler check. Finds jobs that are saved but that no worker has picked up, and puts their ids on the queue again in case the first message was lost.
What has already happened. A job was saved and its credits held, but there is no message for it in the queue. Without this check nothing would ever wake a worker for it.
Steps inside the function
Read a small batch of jobs that are ACCEPTED, still inside their 30-minute limit, and were never sent or were last sent longer ago than the cooldown.
Skip them all if the provider or generation is switched off.
For each job, update last_dispatch_at to now, only if the job is still ACCEPTED. No row changed: skip it.
Send the job id to the queue.
If the send fails, do nothing more. The next round tries again.
Example. The API crashed right after saving a job, so its message was never sent.
Input:
jobs 5000...0014: status ACCEPTED, last_dispatch_at null,
                  dispatch_deadline in 10 minutes
Output:
jobs 5000...0014 : last_dispatch_at now
SQS              : message { "job_id": "5000...0014" }
What happened. The scheduler noticed the job waiting and sent its id. The time of sending was saved, so the next round does not send it again too soon.
What comes next. The queue delivers the id, and "Claim the job" runs.
Note: The length of the cooldown is not set in your plan yet.
Close overdue jobs
What it is. A scheduler check. A job that no worker started within 30 minutes is failed and its credits returned, so credits are never held forever.
What has already happened. The job was accepted two hours ago. Whatever went wrong, no worker claimed it within its 30 minutes.
Steps inside the function
Read a small batch of jobs that are ACCEPTED and past their dispatch_deadline.
For each one, in its own transaction, set it to FAILED with an update that only matches a job still ACCEPTED.
Set safe_error_code GENERATION_FAILED, an internal code such as DISPATCH_DEADLINE_EXCEEDED, and finished_at.
Wallet: move the whole hold back to available. Insert the RELEASE row.
Commit. One job failing to close does not stop the others.
Example. Dev's job was accepted two hours ago and never started. It holds 2 credits.
Input:
jobs 5000...0013: status ACCEPTED, dispatch_deadline 90 minutes ago, reserved_credits 2
credit_accounts (Dev): 18 / 2
Output:
jobs            : FAILED, safe_error_code GENERATION_FAILED
credit_accounts : 18 / 2  ->  20 / 0
credit_ledger   : + RELEASE  available +2, reserved -2, key "release:5000...0013"
What happened. The job was closed as failed and Dev got his 2 credits back. Closing it also frees one of his org's 4 job slots.
What comes next. If a late message for this job still turns up, "Claim the job" finds it FAILED and stops.
Expired leases
What it is. A scheduler check. Finds jobs marked as processing whose worker went silent, and decides what is safe to do with each.
What has already happened. Two workers claimed jobs and then went silent. Their 180-second claims have run out.
Steps inside the function
Read a small batch of jobs that are PROCESSING with lease_expires_at in the past, each with its current attempt.
Clear the job's token first, so the old worker can no longer write if it wakes up.
Attempt still PREPARED and the job inside its 30-minute limit: the provider was never called, so set the job back to ACCEPTED and close the attempt. The "Resend" check will queue it.
Attempt still PREPARED but past the limit: fail and refund.
Attempt SUBMITTING: a call may have gone out. Set the attempt to UNKNOWN and the job to RECONCILING with resolution_deadline = now + 15 minutes. Never call the provider again.
Example. Two stuck jobs: one worker died before calling the provider, the other during the call.
Input:
jobs 5000...0012: PROCESSING, lease ran out 5 min ago,  attempt PREPARED
jobs 5000...0011: PROCESSING, lease ran out 20 min ago, attempt SUBMITTING
Output:
jobs 5000...0012 : ACCEPTED, token and lease cleared      (safe to run again)
jobs 5000...0011 : RECONCILING, resolution_deadline now + 15 min
job_attempts 6000...0011 : UNKNOWN, cost_status UNKNOWN   (never called again)
What happened. For the first job the provider was never called, so it is safe to queue it again. For the second a call may have gone out, so it is parked as unknown and never repeated.
What comes next. "Resend waiting jobs" queues the first one. "Settle unknown jobs" handles the second.
Settle unknown jobs
What it is. A scheduler check. Tries to settle each unknown job from what was saved in S3, and closes it when the 15 minutes are over.
What has already happened. The job was marked unknown more than an hour ago, so its 15 minutes are long over. Its 3 credits are still held.
Steps inside the function
Read a small batch of jobs that are RECONCILING, each with its attempt.
Look in S3 for the attempt's manifest.json. Its path is known from the org, job and attempt ids.
Receipt found and its checksum matches the audio file: do the "Finish the job" steps, charging by the real length.
Nothing found and the deadline has not passed: leave it for the next round.
Nothing found and the deadline has passed: fail the job and return all the credits.
In that last case our own cost is not assumed to be zero: move the held cost from reserved_micro_usd to committed_micro_usd.
Example. A team job has been unknown for over an hour and no file was ever saved. It holds 3 credits.
Input:
jobs 5000...0010: RECONCILING, resolution_deadline 60 minutes ago, reserved_credits 3
S3: no manifest for attempt 6000...0010
credit_accounts (Studio Team): 169 / 7
Output:
jobs            : FAILED, safe_error_code GENERATION_FAILED
job_attempts    : cost_status UNKNOWN (kept), exposure 0
platform_budgets: reserved -4,583   committed +4,583
credit_accounts : 169 / 7  ->  172 / 4
credit_ledger   : + RELEASE  available +3, reserved -3, key "release:5000...0010"
What happened. No saved audio was found, so the job was closed as failed and the 3 credits returned. We may still have been billed, so the 4,583 micro-USD is counted as spent, not released.
What comes next. Nothing more. The job is final.
Delete files
What it is. A scheduler check. Removes the files of assets that users asked to delete. The API only marked them; this does the real removal.
What has already happened. Ravi pressed Delete. The API marked the clip as pending deletion and stopped handing out links to it.
Steps inside the function
Read a small batch of assets that are DELETION_PENDING.
Delete the asset's file from S3. Deleting a file that is already gone counts as success.
For a voice, also delete it at the provider, using the provider's id from details. "Not found" there counts as success too.
Set the asset to DELETED with deleted_at, only if it is still pending. The row stays, as a record.
If a deletion fails, leave the asset pending. The next round tries again.
Example. Ravi deleted a clip three hours ago.
Input:
assets 7000...0002: media_type audio, deletion_status DELETION_PENDING,
                    s3_key org/2000...0002/jobs/5000...0002/attempts/6000...0002/audio.wav
Output:
S3     : the file is removed
assets : deletion_status DELETED, deleted_at now   (the row stays)
What happened. The file is gone from S3. The row stays as a record, so the job history and the ledger still make sense.
What comes next. Nothing more.
Check balances
What it is. A scheduler check that changes nothing. It confirms the money adds up and raises an alarm if it does not.
What has already happened. Every wallet change writes a ledger row in the same transaction, so the two should always agree. This check proves that they do.
Steps inside the function
For every wallet, add up all its ledger rows: the sum of available_delta and the sum of reserved_delta.
Compare the two sums with the wallet's available and reserved.
Also compare reserved with the holds of the org's unfinished jobs.
Any difference: write an error log and a metric, which sets off the alarm. Never repair it automatically.
Write a "maintenance ran" signal, so a missing run can be noticed too.
Example. The nightly check looks at Ravi's wallet.
Input:
credit_accounts (Ravi): 70 / 8
credit_ledger (Ravi)  : sum of available_delta = 70, sum of reserved_delta = 8
unfinished jobs       : 2 + 6 = 8 held
Output:
all three agree: nothing to report
(a difference would log BALANCE_MISMATCH with the org id and raise the alarm)
What happened. Ravi's wallet matches his ledger and his unfinished jobs. Nothing is written.
What comes next. If the numbers ever differ, the alarm fires and a person investigates.
Startup
What it is. Runs once when AWS starts a new copy of the worker. Loads the settings and decides, for each event, which of the three modes to run.
What has already happened. No copy of the worker was running when the message arrived.
Steps inside the function
Read the plain settings from environment variables and the secrets (database address, provider keys) from SSM.
Check them with a Zod schema and stop at once if one is missing.
Create the database connection, the queue sender, the storage client and one adapter per provider.
For each event, look at where it came from: the main queue runs a job, the dead-letter queue runs the dead-letter steps, the scheduler runs the six checks.
An event from anywhere else is refused.
Example. AWS starts a fresh copy of the worker because a message arrived.
Input:
environment: NODE_ENV=production, CONFIG_PATH=/film-assets/prod/worker
SSM        : DATABASE_URL, GEMINI_API_KEY, OPENROUTER_API_KEY
event      : from the main queue's address
Output:
ready: { db, queue, storage, providers: { mock, gemini, openrouter } }
this event is routed to: run a job
What happened. Settings and keys were loaded once, and the event was recognized as a main-queue message.
What comes next. Claim the job.
Database columns the Worker Lambda reads and writes
These tables read the same way as the API Lambda's. Tasks with no Postgres dot are left out: Call the provider, Store the audio and Startup.
SQS queue delivers a job id
Task | Reads | Writes
Claim the job
Only if the job is still ACCEPTED. The lease is 180 seconds. | jobs: id, status, org_id, service, normalized_input, pricing_rule_id, pricing_version, billing_details | job_attempts (new row): job_id
jobs (update): status, execution_token, lease_expires_at, current_attempt_id
Authorize the call
Model still switched on, and this month's budget can cover the estimated cost. The provider column (mock, gemini or openrouter) says which API to call. Each designed voice in the input is swapped for the provider id kept in its details. | jobs: id, execution_token
pricing_rules: id, provider, model, enabled
pricing_rule_ledger: pricing_rule_id, version, provider_cost_micro_usd_per_unit
platform_budgets: month, limit_micro_usd, committed_micro_usd, reserved_micro_usd
assets: id, org_id, media_type, deletion_status, details | platform_budgets (update): reserved_micro_usd
job_attempts (update): phase, estimated_cost_micro_usd, cost_status, budget_month, exposure_micro_usd, submitted_at
Finish the job
One transaction, only if execution_token still matches. The asset is a clip or, for Voice Design, a voice. | jobs: id, status, execution_token, org_id, project_id, reserved_credits, billing_details, pricing_rule_id, pricing_version
pricing_rule_ledger: pricing_rule_id, version, credits_per_unit
job_attempts: id, budget_month, exposure_micro_usd | job_attempts (update): phase, provider_request_id, result_s3_key, manifest_s3_key, usage, actual_cost_micro_usd, cost_status, exposure_micro_usd, finished_at
platform_budgets (update): reserved_micro_usd, committed_micro_usd
assets (new row): org_id, job_id, attempt_id, project_id, media_type, s3_key, mime_type, bytes, checksum_sha256, details
jobs (update): status, charged_credits, billing_details, finished_at, execution_token, lease_expires_at
credit_accounts (update): available, reserved
credit_ledger (new row): org_id, job_id, kind, available_delta, reserved_delta, operation_key, actor_type
Or fail and refund
One transaction. All held credits go back; the held budget is released. | jobs: id, status, execution_token, org_id, reserved_credits
job_attempts: id, budget_month, exposure_micro_usd | job_attempts (update): phase, provider_request_id, failure_code, cost_status, exposure_micro_usd, finished_at
platform_budgets (update): reserved_micro_usd
jobs (update): status, safe_error_code, internal_error_code, finished_at, execution_token, lease_expires_at
credit_accounts (update): available, reserved
credit_ledger (new row): org_id, job_id, kind, available_delta, reserved_delta, operation_key, actor_type
Or mark as unknown
Credits and budget stay held. The deadline to settle is 15 minutes. | jobs: id, status, execution_token | job_attempts (update): phase, cost_status, failure_code
jobs (update): status, resolution_deadline, execution_token, lease_expires_at

If "Authorize the call" refuses the job (model switched off, or budget full), "Or fail and refund" runs with no budget held. The attempt then stays PREPARED and only failure_code and finished_at are set, because the schema allows REJECTED only once a budget month and a submit time exist.
Dead-letter queue delivers a failed job
Task | Reads | Writes
Look at the job
Finished, or a worker still holds a valid claim: do nothing. | jobs: id, status, org_id, reserved_credits, lease_expires_at, current_attempt_id
job_attempts: id, phase, budget_month, exposure_micro_usd | Nothing
Fail and refund
One transaction. For a job that never started, whose worker is gone, or that is unknown with no owner. If a call may have gone out, its cost is kept as spent. | Nothing | jobs (update): status, safe_error_code, internal_error_code, finished_at, execution_token, lease_expires_at
job_attempts (update): cost_status, failure_code, exposure_micro_usd, finished_at
platform_budgets (update): reserved_micro_usd, committed_micro_usd
credit_accounts (update): available, reserved
credit_ledger (new row): org_id, job_id, kind, available_delta, reserved_delta, operation_key, actor_type

Scheduler fires every 15 minutes
Task | Reads | Writes
Resend waiting jobs
ACCEPTED jobs still inside their dispatch deadline. | jobs: id, status, last_dispatch_at, dispatch_deadline | jobs (update): last_dispatch_at
Close overdue jobs
ACCEPTED jobs past their dispatch deadline. | jobs: id, org_id, status, dispatch_deadline, reserved_credits | jobs (update): status, safe_error_code, internal_error_code, finished_at
credit_accounts (update): available, reserved
credit_ledger (new row): org_id, job_id, kind, available_delta, reserved_delta, operation_key, actor_type
Expired leases
PROCESSING jobs whose worker went silent. Provider not called yet: back to ACCEPTED. Call may have gone out: RECONCILING. | jobs: id, status, lease_expires_at, current_attempt_id
job_attempts: id, phase | jobs (update): status, execution_token, lease_expires_at, resolution_deadline
job_attempts (update): phase, cost_status, failure_code, finished_at
Settle unknown jobs
RECONCILING jobs. Receipt found in S3: same writes as Finish the job. None by the deadline: the writes listed here. | jobs: id, org_id, project_id, status, resolution_deadline, current_attempt_id, reserved_credits, billing_details, pricing_rule_id, pricing_version
job_attempts: id, phase, budget_month, exposure_micro_usd
pricing_rule_ledger: pricing_rule_id, version, credits_per_unit | job_attempts (update): failure_code, exposure_micro_usd, finished_at
platform_budgets (update): reserved_micro_usd, committed_micro_usd
jobs (update): status, safe_error_code, internal_error_code, finished_at
credit_accounts (update): available, reserved
credit_ledger (new row): org_id, job_id, kind, available_delta, reserved_delta, operation_key, actor_type
Delete files
Assets a user asked to delete. Removes the file from S3 and, for a voice, deletes it at the provider using details. | assets: id, media_type, s3_key, details, deletion_status, deletion_requested_at | assets (update): deletion_status, deleted_at
Check balances
Each wallet must equal the sum of its ledger rows. | credit_accounts: org_id, available, reserved
credit_ledger: org_id, available_delta, reserved_delta | Nothing

When "Settle unknown jobs" finds no receipt by the deadline, the held cost moves from reserved_micro_usd to committed_micro_usd. The schema's rule is that an unknown cost counts as spent.
Full system
The two Lambdas never call each other. Their only links are the job queue and the database.

Arrows run from the caller to what it calls. The browser talks to Vercel, Cognito, API Gateway and S3 directly; Vercel never talks to AWS, and audio never passes through a Lambda on its way to the user.
Connections not drawn in the full-system diagram
Three links are left out of the full-system diagram so its arrows do not cross.
Link | What it is
Worker Lambda to SQS queue | During maintenance, the worker resends jobs that were never picked up
Both Lambdas to SSM | Each reads its settings at startup. Only the worker may read the provider keys (Gemini and OpenRouter)
Both Lambdas and both queues to CloudWatch | Logs, metrics and alarms, which notify the operator through SNS

The API Lambda has no arrow to S3 because signing a download link is a calculation. It does not call S3.
Database tables across both Lambdas
The full-system diagram shows both Lambdas connected to Neon Postgres. This section shows what travels on those two arrows, table by table.
Which tasks use each table
Table | Written by | Read by
organizations | API: Find or create user | API: Check org access, Profile
users | API: Find or create user | API: Find or create user
memberships | API: Find or create user | API: Check org access, Profile
platform_admins | No task | API: Profile, Admin: every action
projects | API: Projects: create, Projects: rename or archive | API: Projects: list, Projects: rename or archive, Submit job, Assets: move
pricing_rules | API: Admin: switch a model on or off | API: Catalog, Estimate, Submit job, Job status, Admin: new price, Admin: switch a model on or off
Worker: Authorize the call
pricing_rule_ledger | API: Admin: new price | API: Catalog, Estimate, Submit job, Admin: new price
Worker: Authorize the call, Finish the job, Settle unknown jobs
platform_budgets | Worker: Authorize the call, Finish the job, Or fail and refund, Fail and refund, Settle unknown jobs | Worker: Authorize the call
credit_accounts | API: Find or create user, Submit job, Admin: grant or adjust credits
Worker: Finish the job, Or fail and refund, Fail and refund, Close overdue jobs, Settle unknown jobs | API: Wallet: balance, Submit job, Admin: grant or adjust credits
Worker: Check balances
jobs | API: Submit job
Worker: Claim the job, Finish the job, Or fail and refund, Or mark as unknown, Fail and refund, Resend waiting jobs, Close overdue jobs, Expired leases, Settle unknown jobs | API: Submit job, Job status, Assets: list
Worker: Claim the job, Authorize the call, Finish the job, Or fail and refund, Or mark as unknown, Look at the job, Resend waiting jobs, Close overdue jobs, Expired leases, Settle unknown jobs
job_attempts | Worker: Claim the job, Authorize the call, Finish the job, Or fail and refund, Or mark as unknown, Fail and refund, Expired leases, Settle unknown jobs | Worker: Finish the job, Or fail and refund, Look at the job, Expired leases, Settle unknown jobs
credit_ledger | API: Submit job, Admin: grant or adjust credits
Worker: Finish the job, Or fail and refund, Fail and refund, Close overdue jobs, Settle unknown jobs | API: Wallet: ledger
Worker: Check balances
assets | API: Assets: move, Assets: delete
Worker: Finish the job, Delete files | API: Projects: list, Submit job, Job status, Assets: list, Assets: download link, Assets: move, Assets: delete
Worker: Authorize the call, Delete files
admin_audit | API: Admin: every action | No task

What an asset row holds
Since migration 0002, assets keeps a real column only for what every type of asset has. Everything else is in the JSON column details, and media_type says which keys to expect.
Type | media_type | Its one file | In details
Audio clip (TTS) | audio | The clip | duration_ms, voices (speaker, voice id and whether it is built-in or designed)
Audio clip (SFX, BGM) | audio | The clip | duration_ms
Designed voice | voice | Its sample audio | duration_ms, provider_voice_id, name, language_code, gender
Image, video (later) | To be added | The file | For example width, height, duration_ms. No new columns needed

A designed voice's asset id is the voice id the app and TTS jobs use. The provider's own id stays in details and is never sent to the browser.
Columns no task writes yet
Six sets of columns are read by the tasks, or needed by them, but nothing in the two maps writes them. For now they can only be set by the seed script or by hand in SQL. Each one needs a home, most likely under Admin.
Columns | What is missing
platform_budgets: month, limit_micro_usd | Creating each month's budget row. "Authorize the call" needs one for the current month
users, organizations, memberships: is_active | Suspending and restoring a user, an org or a membership. The flags are read on every request
platform_admins: user_id, is_active, granted_by | Making someone an admin, or removing them
pricing_rules: service, provider, model, billing_unit, created_by | Adding a new model. Admin can only switch an existing model and add prices to it
organizations with kind TEAM, and memberships for other people | Creating a team and adding or removing its members. First login only creates the personal org
projects: description | The list returns it, but create and rename in the contract only send name

Columns written but never read by the app
These are kept for support, cost checks and audit, and are read by a person, not by a task: all of admin_audit; on job_attempts the provider reference, usage, costs, failure code, times and file paths; jobs.internal_error_code and jobs.max_authorized_credits; assets.bytes and assets.checksum_sha256; the actor columns and operation_key on credit_ledger; and pricing_rule_ledger.reason.
From diagram to code
Each row and lane in the task maps becomes one piece of code.
In the diagrams | Becomes
Grey rows in the API Lambda map | Middleware, built once
Task rows in the API Lambda map | One module each, with routes and database queries
A lane | One small adapter (database client, queue, storage, provider, settings) with a real and a local version
Task groups in the Worker Lambda map | The worker's three functions: run a job, handle a dead letter, run maintenance

The build list is five adapters, four middleware steps, ten API modules and three worker functions.
````
