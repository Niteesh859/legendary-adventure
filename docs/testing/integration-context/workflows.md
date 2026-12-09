# Workflows, state machines and consistency contracts

Source conventions: implemented API behavior is from `backend/src/phase2/api.ts` and `backend/src/modules`. Sections 10–13 of `PROJECT_CONTEXT.md`, §3.1, ADR 0003 and the Phase 3 plan govern planned behavior. The older Word map supplies assumed parameter names and result shapes. Exact planned SQL, safe codes, batch sizes and counter names require an executable contract or owner decision where sources differ.

## Implemented API workflows

| Workflow | Trigger and prerequisites | Operations and commit point | Alternative or failure state |
|---|---|---|---|
| Identity and profile | Signed local JWT or already verified Gateway access claims, valid issuer/client and API scope | Adapter claim context → `onboard(pool,iss,sub)` → existing user or one transaction with org, user, membership and empty wallet → route `/me` or `/orgs`. First response follows commit. No queue or S3 changes. | Malformed claims stop before DB. Suspended user stops after read. Concurrent loser on the identity unique constraint rolls back all provisional rows, reads winner, returns same identity. Unexpected statement error rolls back every insert. |
| Organization access and lists | Valid auth and org UUID | `membership(db,org,user)` joins active personal org, active member and user. Detail projections and `list` scope by org. Credits balance reads wallet; history uses composite time/UUID ordering. | Invalid UUID 400, inaccessible org 403, missing detail 404. Wrong-org cursor cannot import another tenant's time position, so the query returns an empty page. Wallet ledger endpoint remains planned. |
| Create and edit project | Owner; valid name, valid target for edit | Org lock via `mutation`; insert project with actor membership or update same-org active/archived row. Commit then return DTO. | Active case-insensitive name collision is 409, rollback. Archived name may duplicate; reactivation/restore can collide. No automatic default project. |
| Archive/unarchive | Owner and active/archived target respectively | Org lock, scoped project row lock, update status, commit 204. | Missing/deleted 404, invalid source 409. Archive retains authorized asset reads. New estimates/jobs referencing it fail. |
| Trash project | Owner, active/archived target, no original associated ACCEPTED/PROCESSING/RECONCILING job | Org lock, project row locked, `SELECT 1 ... LIMIT 1` on original project jobs, set status TRASHED, prior state, time and `purge_after=now()+interval '15 days'`; mark active currently placed audio/compatible asset rows TRASHED with `trashed_by_project`. Commit 204. | Repeat TRASHED is no-op, active job 409. All child writes rollback with parent on error. Independently trashed or otherwise placed assets survive. Audio and manifest stay physically present. |
| Restore/purge request project | Owner, trash for restore, trash or purge-pending for purge | Under org lock restore prior state and only TRASHED children bearing this provenance, or advance project and its still-TRASHED children to PURGE_PENDING. Commit 204 or 202, respectively. | Restore fails on invalid state or active name conflict. Purge request is durable and prevents restoration. Physical deletion and creative erasure are pending Worker work. |
| Read/rename asset or WAV URL | Active membership. Ordinary asset requires active audio and same-org parent ACTIVE/ARCHIVED or no parent. Writes require owner. | Tenant list/detail projection, title update under org lock, or select eligible key and call `signWav(key)` after authorization. Sign only `original.wav` for the recorded org/job/attempt and return expiry, no-store. Client GET or Range against S3. | Trashed/deleted/mismatched key => 404. Signer unavailable => 503. Signing alone does not prove object existence. Already issued URL can survive trash until expiry/deletion. |
| Trash/restore/purge request asset | Owner, scoped audio record | Org and asset locks. Active→trash timestamps. Restore trash to active, clear fields, keep parent if accessible or set NULL. Purge request sets PURGE_PENDING. Repeat TRASHED delete and pending purge are idempotent. | Invalid source returns 409, missing/deleted 404. No S3 changes. Independent restore with unavailable parent unfiles the asset. General move API is absent. |
| Estimate | Authorized owner with local config, sanitized single-speaker TTS request | Normalize CRLF/CR to LF, NFC and trim, lower-case project ID. Transaction rechecks ownership, optional ACTIVE project `FOR SHARE`, latest effective enabled mock pricing. `estimateCredits` computes quote. No stored quote, wallet write, provider or queue. | Project 404/409, unknown/missing/disabled price or invalid policy 503, unauthorized voice/limit 400. |
| Admit | Estimate-form request + max authorization + key and active owner | Org lock → scoped replay read → project/capacity guard → share mock provider row → price select → validate authorization → persist ACCEPTED job with HMAC, immutable price/estimate snapshot and dispatch deadline → reserve using SQL function → commit. Returns 202. | Match replays current result under recorded key, even after input erasure. Change conflicts. Missing historical key/reservation fails closed. Empty wallet/overflow/active cap rejects and rolls back all writes. No queue message from current code. |
| Admin grant | Active platform admin, target personal org, decimal positive amount, reason, key | Admin prefix read then `manualCreditGrant` locks target org, shares actor user, checks previous ledger/audit for identical terms, atomically increments balance, appends GRANT and CREDIT_GRANT audit. Returns 200 original/new `grant_id,credits`. | Same actor/target/key+terms returns original grant, changed terms conflict. New grant for inactive target fails. Missing row/amount overflow or transaction error leaves all accounting/audit unchanged. |
| Admin account state | Active admin; valid user/org target and reason | Update known table by UUID and append audit in same transaction; after commit 204. | Unknown target 404, own-user mutation 409. Future tighter coordination with admin privilege revocation and admission needs explicit protocol. |
| Catalog, ledger, pricing, model switch | Planned. Catalog intended to expose allowed model/voice/rate capabilities. Ledger is tenant financial history. Price append and switches need platform role and audit. | Current admission reads immutable price versions and enabled model/provider rows. Future price changes must append a version, preserve existing snapshots and audit action. Disablement must prevent new submission under shared lock while preserving already authorized work. | No routes, code or completed response schemas for these operations in the snapshot. §8 of the unit spec lists disabled models, and final visibility and pricing data contract need reconciliation. |

## Approved generation path and commit boundaries

```mermaid
sequenceDiagram
  participant A as API Lambda
  participant DB as PostgreSQL
  participant Q as SQS
  participant W as Worker Lambda
  participant P as Provider
  participant S as Private S3
  A->>DB: Org lock, job + reservation + RESERVE
  DB-->>A: Admission commits (implemented)
  A->>Q: Planned versioned job-ID wake-up after commit
  Q->>W: Main ARN, one SQS record
  W->>DB: Fenced claim + PREPARED attempt
  W->>DB: Authorize exposure and commit SUBMITTING
  W->>P: Single bounded request
  P-->>W: Audio + usage or failure
  W->>S: Conditional original WAV then immutable manifest
  W->>DB: Final fence, publish asset, settle credits and expense
  DB-->>W: Terminal commit
  W-->>Q: Successful invocation acknowledges delivery
```

| Step | Input and eligibility | Durable/external behavior and subsequent state |
|---|---|---|
| Direct dispatch (planned) | Newly committed ACCEPTED job; trusted internal ID. Approved payload contains only version and job ID. Harness uses `{"schema_version":1,"job_id":"<uuid>"}`. | Send outside transaction then conditionally record `last_dispatch_at`. Sender failure leaves durable hold, job and no guaranteed message, and caller still receives 202. If send succeeds but timestamp recording fails, one or more copies may exist. Repair scans redispatch eligible rows. IDEMPOTENT replay must never reserve/spawn again. |
| Claim (planned) | Known main ARN; valid body; existing job ACCEPTED with `dispatch_deadline > now()`. Historical `claimJob(record)` returns claim result containing job, attempt ID and token. | Short transaction under consistent org locking checks state, changes status to PROCESSING, assigns fresh token and 180-second configurable lease, inserts PREPARED attempt and links job to current attempt. One winning claim. Nonclaimable terminal/live duplicate can be acknowledged, DB error retries, malformed input handling comes from unit decision and current handler still throws disabled. |
| Authorize provider (planned) | `authorizeCall({job,attemptId,token})`, stable fence, matching current attempt/lease, bound input/model, optional project still active, provider and live switch, global budget | Lock in approved order under org and consistent provider/budget lock convention. Verify available monthly headroom including unresolved carryover. Set attempt SUBMITTING, month, exposure and submitted timestamp, commit before external call. If guard fails, no call and eligible failure settlement releases wallet. |
| Submit (planned) | `callProvider({provider,model,input})` in Word abstraction, from authorized attempt | One bounded provider request, abort deadline leaves time for storage/persistence. No automatic paid retry/fallback. Keep request ID and usage when known. Provider network I/O occurs outside SQL transaction. A crash after SUBMITTING can leave ambiguous expense even if the HTTP call never began. |
| Validate and persist (planned) | Audio, verified MIME/PCM metadata, duration/byte bounds and usage | Measure PCM, wrap original WAV where required without unnecessary resampling, SHA-256 and exact size, then conditional WAV and manifest writes. Verify size/content/checksum and identity ownership before publish. Persist known expense evidence independently if storage fails. |
| Finalize (planned) | `finishJob({jobId,attemptId,token,stored,providerRequestId,usage})`, live ownership or fresh recovery fence, verified durable WAV + manifest, enough usage evidence | One transaction settles provider exposure independently, updates attempt, publishes one asset, settles wallet and reservation, appends terminal ledger and marks COMPLETED. SQS acknowledges after durable commit/no-op. No second asset or ledger action on duplicate. User can read job then authorized WAV link. |

Approved illustrative claim SQL, from §10.2, is a design predicate. The actual Worker has no SQL:

```sql
UPDATE jobs SET status = 'PROCESSING', execution_token = $2,
  lease_expires_at = NOW() + INTERVAL '180 seconds'
WHERE id = $1 AND status = 'ACCEPTED' AND dispatch_deadline > NOW()
RETURNING id;
```

Owner-sensitive writes must also match current token/attempt and live lease where relevant and check affected count. Expiration must re-read under the same serialization strategy. Logical equality at dispatch deadline means ineligible for claim under the approved strict greater-than predicate. Lease equality is treated as expired in the authored assumptions. Exact SQL clocks and production isolation for planned operations remain open.

## Failure and recovery checkpoints

| Failure or race | Durable state immediately after failure | Approved resolution and terminal expectation |
|---|---|---|
| Failed initial dispatch or commit-to-send crash | ACCEPTED, one RESERVED hold and RESERVE ledger, SQS possibly empty, no S3 object. | Repair within dispatch deadline, otherwise atomic FAILED/RELEASED and one RELEASE. |
| Send succeeded, crash before `last_dispatch_at` write | ACCEPTED or already claimed. One or more visible/inflight messages possible. Hold unchanged. | Conditional timestamp update; duplicates become wake-ups only. |
| Two deliveries, or job insert competes for credits | Real DB serialization and constraints pick winner. No new attempt on claim loser. | Verify DB state after commit: one live owner and attempt, or one durable admission and reserve. Losers cannot charge or write output. |
| Pre-submit process failure / expired PREPARED | PROCESSING with expired fence, no paid call authorized, hold remains. | Acquire recovery ownership and release/replace old execution token. Reaccept only with time and provider permission; next dispatch can drive a new PREPARED attempt. After deadline fail/release. Installed attempt constraint requires submission metadata for non-PREPARED phases, so decide how a never-submitted attempt is closed. |
| Confirmed unbilled rejection | Already SUBMITTING, no usable audio. | Atomic failure and full wallet release, provider exposure released on proven nonbillable. Invalid credentials persist provider pause and alert. A generic uncertain response cannot be booked as a proven free rejection. |
| Timeout or uncertain provider outcome | SUBMITTING with exposure, possible no result. Current app has no such transition. | §10.3 allows immediate fail/release when recoverable output is conclusively absent and ownership safely resolved. Otherwise RECONCILING with fixed deadline. Keep unknown exposure or record confirmed expense. Older unit decision labels timeout immediately billed/spent; exact accounting policy needs reconciliation. |
| Audio success, first PUT fails | No published asset. SQL may retain paid cost and usage and held wallet; S3 absent or uncertain if response lost. | Bounded idempotent object operation, verify existence and integrity. Recover when durable evidence is sufficient, otherwise release at policy deadline and retain platform expense. |
| WAV stored, manifest not stored | WAV may remain private without publish permission, held wallet/unknown state. | A verified receipt is required for settlement. Safe retry of immutable manifest when original evidence remains available. Missing/corrupt evidence at decision deadline means fail/release, then orphan cleanup under grace and fence. |
| Both stored, final DB commit fails | Both immutable objects exist, DB transaction rolls back terminal update/asset/ledger. Existing paid exposure/hold can remain. | Retried delivery may skip live claim. Expired lease leads to fenced recovery using durable evidence. Exactly one terminal commit. When outcome of COMMIT is ambiguous, re-read durable state before deciding anything. |
| Stale worker finalization vs lease recovery | Only current fence may publish. Stale local result could leave immutable orphan objects. | Winner uses fresh token; no stale terminal or paid write. Terminal job stays terminal and no late customer charge. Later known cost may be recorded separately. |
| DLQ races with live worker/settlement | Candidate read may be stale and message may overlap with live lease. | Recheck eligibility under lock before update. Terminal/missing/active-lease no-op when policy permits. Eligible job FAILED plus one RELEASE in same transaction; acknowledge after commit. DB error retries. No paid redrive; orphan output remains for cleanup. |
| Storage unavailable during reconciliation | Persist read failure distinction from conclusive missing/corrupt proof. | Word confirmed SK-11 waits to next scan even after deadline. Approved §11 closes unresolved by deadline, alerts on missed deadlines. Clarify outage policy, avoid rolling deadline and keep hold/exposure durable until resolved. |
| Purge after S3 deletion failure | PURGE_PENDING, no restore/ordinary signing. One or both objects may still exist. | Retry idempotent deletes and verify absence of required objects, then tombstone/erase under lock. Retain financial and HMAC evidence and protected moved assets. |
| Reconciliation mismatch | Existing balances, ledger and reservations remain. | Emit metrics/log/alert. Avoid silent financial repair. |

## Finance and concurrency

Let (A) be available credits and (H) reserved. Let (R) be the authorized reservation and (C) the final actual charge after applying the cap.

| Event | Delta `(available,reserved)` | Ledger and status |
|---|---|---|
| Grant G > 0 | `(+G,0)` | GRANT, ADMIN with actor ID/reason; global operation key `manual-grant:<org>:<actor>:<key>`, plus audited correlation. |
| Reserve R > 0 | `(-R,+R)` | RESERVE, USER with request actor, `reserve:<jobId>`, reservation RESERVED, job ACCEPTED. |
| Settle | `(R-C,-R)` | SETTLE, SYSTEM planned, Word key `settle:<jobId>`; SETTLED with actual charge C, COMPLETED. |
| Release | `(+R,-R)` | RELEASE, SYSTEM planned, Word key `release:<jobId>`; RELEASED with null settled amount, FAILED. |
| Adjust | `(nonzero signed delta,0)` | Schema has ADJUST and admin/reason shape. General admin adjustment workflow and API are unimplemented. |

`A >= 0`, `H >= 0`, `A+H <= signed PG BIGINT max`, `0 <= C <= R <= max_authorized_credits`. For a wallet created at zero, `A = SUM(available_delta)`, `H = SUM(reserved_delta) = SUM(authorized_amount for RESERVED reservations)`. A successful job has one reserve and exactly one terminal SETTLE, failure has the appropriate RELEASE. SQL shape and unique indexes protect ledger identity. SQL checks do not enforce full cross-table accounting equality. Manual grant and admission failures mid-transaction leave no intermediate committed wallet, ledger, reservation, job or audit. Losing an active-job race leaves competitor's baseline unchanged. Replay returns same durable admission/grant and leaves ledger unchanged. An unknown or late expense never causes a second customer charge.

Actual local estimator with nonnegative integer meters uses `ceil(x/d)=(x+d-1)/d` with BigInt division. Let `U=UTF8Bytes(normalized text)+UTF8Bytes(normalized style or empty)`; `T=U*output_ms_per_input_token`. `expectedCredits = ceil(U*input_credits_per_thousand/1000)+ceil(T*credits_per_unit/60000)+fixed_fee_credits`. `R=ceil(expectedCredits*(10000+buffer_bps)/10000)`. `providerEstimate=ceil(U*input_micro_usd_per_thousand/1000)+ceil(T*provider_cost_micro_usd_per_unit/60000)+fixed_fee_micro_usd`. Bounds and voice compatibility are versioned. R and expense estimate must fit PostgreSQL BIGINT. Actual settlement rates/provider usage mapping remain planned. Approved provider accounting reserves conservative exposure before submission against monthly limit, releases only proven nonbillable exposure, moves confirmed cost into committed and retains uncertain exposure even after customer refund. Record overage and pause/alert, never clamp provider cost to customer credits. Preserve original UTC budget month and account for open prior exposures before new spending.

| Concurrent/repeated operation | Current mechanism or approved future protocol | Outcome and remaining constraint |
|---|---|---|
| Concurrent login | Actual default DB isolation, `users_identity_uq` plus deferred tenant guards, loser catches exact violation and re-reads | One personal org/user/owner/wallet; no orphan IDs. |
| Concurrent credit grants/admissions | Actual org `FOR UPDATE`, locks then writes; wallet predicates protect balance and arithmetic; unique ledger operations | Committed order controls credits. Independent organizations can proceed, except shared provider/budget when implemented. |
| Duplicate job key | Under org lock scoped replay before new checks, unique `jobs_idempotency_uq`, recorded key version | Equal terms return current job; mismatched terms 409; unavailable historical key 503. |
| Active cap / reconciling cap | Actual active partial uniqueness and check under org lock. Reconciling uses count under same lock with bounded limit. | One active job; at limit no new admission; current guard is admission-only. Worker transitions and maximum reconciling interaction need implementation. |
| Concurrent project/asset changes | Actual app org lock, target locks in lifecycle ops; project admission shares lock and requires active project | Earlier commit sets eligibility, subsequent rechecks. Reads/signing outside write transaction may race with trash; earlier signed URL expiry semantics apply. |
| Claim / completion / scheduler / DLQ races | Planned shared org/resource order and state/attempt/token/live-lease rechecks, one terminal ledger constraint | Stale actor affects zero rows. Expired lease may be recovered, terminal states never reopen. |
| Repeated grants/refunds | Grant replay already implemented under lock. Refund planned via reservation/status conditional update and unique terminal ledger index. | Original grant or one release; no duplicate refund or partial terminal write. |
| Overlapping sweeps | Planned bounded indexed eligibility read, guarded claims/transitions and idempotent external operations | Safe duplicate wake-up allowed, no duplicate paid submission/financial terminal action. Exact cooldown and coordination await implementation. |

## Lifecycle and maintenance

| Lifecycle | Allowed transitions and guards |
|---|---|
| Job | New ACCEPTED on committed reservation. ACCEPTED→PROCESSING on fenced claim. PROCESSING→ACCEPTED only expired PREPARED, fenced before any submission and still within dispatch policy. PROCESSING→RECONCILING for unknown/persistence, fixed deadline. PROCESSING or RECONCILING→COMPLETED only verified output, expense plus credit settlement and live owner/recovery fence. ACCEPTED/PROCESSING/RECONCILING→FAILED under eligible failure, deadline or DLQ policy and release together. Terminal states have no customer-facing outbound transition. Current API exposes DB RECONCILING despite Word assumption of PROCESSING. |
| Attempt | PREPARED on claim; PREPARED→SUBMITTING after budget/lease proof; SUBMITTING→SUCCEEDED, REJECTED or UNKNOWN based on evidence. UNKNOWN can resolve with verified output/usage or become terminal unresolved expense while job closes. Confirmed classification and exact no-call close shape require code. Installed `job_attempts_budget_before_submit_ck` requires `budget_month` and `submitted_at` for every non-PREPARED phase. |
| Asset | Create ACTIVE on terminal publication, at most one per job. ACTIVE→TRASHED via delete or parent trash, TRASHED→ACTIVE while recoverable, TRASHED→PURGE_PENDING via explicit or due purge, PURGE_PENDING→DELETED after verified deletion. Tombstone terminal. No new URL in trash/pending/deleted. |
| Project | New ACTIVE, ACTIVE↔ARCHIVED, either→TRASHED if no nonterminal original job, trash→prior live state or pending purge, pending→DELETED after child safety and required cleanup. Terminal tombstone. |
| Credit reservation / transactions | RESERVED→SETTLED or RELEASED once, authoritative ledger entries append-only with unique keys. No state transitions for individual append-only ledger rows. |

Maintenance ordering below is the historical proposed orchestration (Word §§24–29, 37). Scheduler passes `{source:"film-assets.scheduler",schema_version:1,environment:"dev"|"prod"}`. Current Worker accepts exact event plus matching APP_ENV and returns wiring status. All checks still planned.

| Operation | Select, guard and outcome |
|---|---|
| 1. `resendWaiting()` | Scan bounded ACCEPTED, before dispatch deadline, eligible provider and generation switch, last dispatch older than cooldown or null. Recheck and send versioned ID outside locks. Conditional timestamp update. Unit contract records a cooldown before send; approved §11 emphasizes failed send or record retried in a later scan. Exact ordering and timestamp semantics open. |
| 2. `closeOverdue()` | Bounded ACCEPTED whose clock reached dispatch deadline, guarded terminal transaction plus release and safe failure code. Race with claim resolves by state/deadline under lock, no active lease release. |
| 3. `expiredLeases()` | PROCESSING with lease expired. Recheck and fence old token. PREPARED safely requeues before dispatch deadline if enabled, otherwise closes and releases. SUBMITTING/UNKNOWN moves to RECONCILING, ambiguity start at expiry with fixed deadline, retains provider exposure. No generation request. |
| 4. `settleUnknown()` | List indexed RECONCILING candidates, try valid stored WAV+manifest or documented non-generating lookup. Acquire fresh fence, verify before provider/credit settlement, close by fixed deadline if unresolved subject to outage decision. Published asset and charge require trusted usage evidence. |
| 5. `deleteFiles()` | Select bounded due TRASHED and PURGE_PENDING assets/projects with existing index support. Move due rows irreversibly to PURGE_PENDING under org lock, delete verified WAV and relevant manifests/orphans outside transaction, confirm physical removal, then erase/tombstone. Exact manifest retention and orphan scan design need approval. |
| 6. `checkBalances()` | Compare wallet counters, aggregate ledger and current reservations; inspect provider uncertainty and operational storage/orphan backlog. Alert without changing balances. Approved cadence may be daily within scheduler. Word snapshot runs all checks each tick. |

Unit `createRunMaintenance` assumes sequential waits, each error isolated/logged and counted, `maintenance_ran` after all checks even when some fail, and `{ran:6,failed,results}`. Actual CDK expects a future `MaintenanceSucceeded` and action enablement condition. If resend executes first, a freshly requeued PREPARED job generally awaits the next sweep. Overlap must remain safe across workers and ticks. Default scan and resolution windows 15 minutes, dispatch deadline 30 minutes, lease 180 seconds; exact batch sizes and resend cooldown remain configurable or unspecified. No separate scheduled Lambda. DLQ handling is a distinct path inside this Worker, no provider retry or new dispatch. Actual harness can demonstrate retry/dead-letter mechanics while Worker deliberately returns errors.

## WAV and provider contract limits

- Current signer/CDK key is `org/{org_id}/jobs/{job_id}/attempts/{attempt_id}/original.wav`. Word fixtures use `audio.wav` plus `manifest.json`. Approved key prefix is project-independent. No application Writer or receipt serializer exists. Treat exact receipt fields/version, HEAD/read verification, retry budget and checksum consistency as required design evidence. Proposed manifest contents include org/job/attempt identities, key, MIME, duration, size, SHA-256, provider request ID/usage and immutable pricing/settlement evidence. One committed asset maps to original attempt. Never publish a partially written pair.
- Conditional put with `If-None-Match: *` and SHA-256 is exercised in emulator harness. Prior object counts as durable only when identity and payload match verified evidence. A conflict different from expected content cannot be treated as success. Current deployed S3 definition uses versioning default, private encrypted prefix scoped objects, no broad expiration of retained WAV. Physical cleanup must account for versions if that policy changes.
- Maintain tombstone job/attempt history and credit/expense evidence through deletion. Preserve original HMAC and key version, price snapshot and financial rows. Erase creative text only when associated retained artifacts no longer require it. Never restore or publish after purge. Existing signed URLs cease at expiry/object deletion. Orphan cleanup must preserve live/recoverable pairs and require terminal/grace conditions.
- Gemini TTS production ID and REST/SDK version are unverified, and no model is enabled from a provider registry. Repo spec mentions candidate Gemini 3.8 TTS families and planned Google Gen AI SDK or documented REST. Exact endpoint, API key header, request serialization, PCM metadata, validation, billing, abort and SDK retry need provider evidence. Until then use controlled local HTTP stub contracts. OpenRouter SFX/BGM and Voice Design endpoint/voice deletion are deferred. No assumed paid retry, status recovery or OpenRouter metadata lookup capability.
- Unit §34 assumes injected `http({url,method,headers,body,signal}) → {status,headers,body}`; `generate(request,{signal})` provides audio buffer, MIME, duration, request ID and usage. Fixtures assume simulated 400/401/403/422/429 are unbilled rejections and 408/5xx/transport/abort/missing audio are uncertain. Header name is unspecified by tests. Verification must distinguish definite provider rejection from uncertain billing. These representative fixtures are synthetic and shortened.

```json
{"responseId":"gem-req-001","candidates":[{"content":{"parts":[{"inlineData":{"mimeType":"audio/wav","data":"<base64>"}}]}}],"usageMetadata":{"promptTokenCount":4,"candidatesTokenCount":50,"totalTokenCount":54}}
```

```json
{"id":"gen-or-001","choices":[{"message":{"role":"assistant","audio":{"id":"audio_1","format":"wav","data":"<base64>"}}}],"usage":{"prompt_tokens":4,"completion_tokens":50,"total_tokens":54}}
```
