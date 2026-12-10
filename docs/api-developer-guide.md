# API developer guide

Use this guide to call the bundled API locally and verify what it commits to PostgreSQL. The walkthrough covers signed authentication, tenant and project access, mock estimates, manual credit grants, job admission, and replay. The machine-readable contract defines the exact request and response schemas. [OpenAPI contract](openapi.yaml)

The local stack supports admission, opt-in mock generation, verified WAV publication and credit settlement. It also supports DLQ resolution and checkpoint recovery. The main walkthrough leaves dispatch paused so you can inspect admission on its own. The scheduled local Worker also advances due trash and verifies physical cleanup. Routine local checks use the mock pricing and voice in this guide. The [Gemini emulator walkthrough](#verify-gemini-tts-with-the-emulator) covers the separately authorized provider path.

## Start the local API

Run these commands from the repository root with Bash, `curl`, `jq`, Docker Compose, Node 26.14.0, and pnpm 11.25.0. The local stack uses PostgreSQL 17.7, the AWS Emulator, and mock prices. [Local environment setup](../LOCAL_DEVELOPMENT.md)

```bash
pnpm --dir backend install --frozen-lockfile
scripts/local up
curl -fsS http://127.0.0.1:5001/health
curl -sS -o /dev/null -w 'Unauthenticated profile HTTP %{http_code}\n' \
  http://127.0.0.1:5001/v1/me
```

Expect `{"status":"ok"}` and HTTP `401`. Choose admission-only or full mock generation when starting the scratch gateway below. The API on port `5000` serves the standalone Express development entry point. Use port `5001` for authenticated requests to the bundled API.

If you also want to test WAV signing with the historical fixtures, run `scripts/local seed-scenarios` now on an empty local application database. An already seeded database is ready for that check. The seed refuses an occupied database. Use the scratch admission walkthrough on any running local stack.

### Open a fresh personal organization for the walkthrough

Use a second gateway so you can exercise the credit and active-job limits even if your regular local account already has an accepted job. The commands use the same database and emulator. A different local JWT issuer gives the scratch account its own user, organization, and wallet. The scratch records persist for review.

In one terminal, start the scratch gateway inside the local API container. Leave this terminal open through the walkthrough. Set `review_dispatch=false` for admission-only checks or `true` to queue new jobs for the bundled mock Worker.

```bash
review_port=5019
review_dispatch=false
docker --context default exec -it \
  -e REVIEW_PORT="$review_port" \
  -e LOCAL_DISPATCH_ENABLED="$review_dispatch" \
  -e COGNITO_ISSUER="http://127.0.0.1:$review_port" \
  filmassets1b-api-1 node --input-type=module -e '
    import { gateway } from "./local/gateway.mjs";
    await gateway(Number(process.env.REVIEW_PORT), "0.0.0.0");
    console.log("Scratch gateway ready");
  '
```

In a second Bash terminal at the repository root, run the rest of the walkthrough in order. The scratch gateway uses the private Docker bridge on the supported Linux host. For a repeat from a clean scratch account, choose an unused port in both terminals. Reusing a port reuses that issuer's account.

```bash
review_port=5019
api_ip=$(docker --context default inspect \
  -f '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' filmassets1b-api-1)
api="http://$api_ip:$review_port"
curl -fsS "$api/health"

refresh_token() {
  token=$(curl -fsS -X POST -H 'X-Local-Test: 1' "$api/local/token")
}

request() {
  local method=$1 path=$2
  local args=(-X "$method" -H "Authorization: Bearer $token")
  if [[ $# -ge 3 ]]; then args+=(-H 'Content-Type: application/json' --data "$3"); fi
  if [[ $# -eq 4 ]]; then args+=(-H "Idempotency-Key: $4"); fi
  curl -sS -w '%{stderr}HTTP %{http_code}\n' "${args[@]}" "$api$path"
}

refresh_token
profile=$(request GET /v1/me)
jq . <<<"$profile"
actor=$(jq -er .id <<<"$profile")
org=$(jq -er .org_id <<<"$profile")
base="/v1/orgs/$org"
grants="/v1/admin/orgs/$org/credits/grants"

request GET /v1/orgs | jq
request GET "$base/credits/balance" | jq
```

`GET /v1/me` returns `id` and `org_id`. First access provisions the user, personal organization, owner membership, and zero-credit wallet. Expect HTTP `200` and a balance of `{"available":"0","reserved":"0"}`. Run `refresh_token` again if the five-minute token expires. Restarting a gateway invalidates tokens it previously issued.

## Walk through projects, credits, and job admission

### Check project rules and calculate an estimate

Create a project and use it to verify the archive rule. The generation request later in the walkthrough omits `project_id`, so it creates an unfiled job.

```bash
project=$(request POST "$base/projects" '{"name":"API review"}' | jq -er .id)
project_path="$base/projects/$project"
request GET "$project_path" | jq

input='{"service":"tts","model":"mock-tts-v1","input":{"text":"Local gateway estimate","voice_id":"mock-narrator"}}'
project_input=$(jq -c --arg id "$project" '. + {project_id:$id}' <<<"$input")

request POST "$project_path/archive"
request POST "$base/estimates" "$project_input" | jq
request POST "$project_path/unarchive"
request POST "$base/estimates" "$project_input" | jq

estimate=$(request POST "$base/estimates" "$input")
jq . <<<"$estimate"
maximum=$(jq -er .max_credits <<<"$estimate")
job=$(jq -c --arg maximum "$maximum" '. + {max_authorized_credits:$maximum}' <<<"$input")
stale=$(jq -c '.max_authorized_credits = "1"' <<<"$job")

request POST "$base/jobs" "$stale" review-stale | jq
request POST "$base/jobs" "$job" review-unfunded | jq
```

Expect `201` on creation and `204` for archive and unarchive. An archived project returns `409 PROJECT_NOT_ACTIVE` for an estimate. After unarchive, the fixture produces `{"estimated_credits":"2","max_credits":"3","pricing_version":1}`. Estimates are advisory. Admission recalculates against the current version and reserves the required amount up to the submitted authorization. The two failed admissions should return `409 ESTIMATE_CHANGED` with the current estimate and `409 INSUFFICIENT_CREDITS`, respectively.

### Grant credits as a platform admin

Organization ownership gives access to the organization API. Grants require the separate platform-admin role. Run the local bootstrap against the scratch user from `/v1/me`.

```bash
grant='{"credits":"10","reason":"Phase 3 API guide"}'

request POST "$grants" "$grant" review-grant | jq
scripts/local bootstrap-admin "$actor"
request POST "$grants" "$grant" review-grant | jq
request POST "$grants" "$grant" review-grant | jq
request POST "$grants" '{"credits":"11","reason":"Phase 3 API guide"}' review-grant | jq
request GET "$base/credits/balance" | jq
```

Expect `403` before bootstrap. After bootstrap, both matching requests return `200` with the same `grant_id` and `"10"` credits. Changing the amount under the same key returns `409 IDEMPOTENCY_CONFLICT`. The balance should be `"10"` available and `"0"` reserved.

### Admit a job and replay it

```bash
accepted=$(request POST "$base/jobs" "$job" review-job)
jq . <<<"$accepted"
job_id=$(jq -er .job_id <<<"$accepted")

request POST "$base/jobs" "$job" review-job | jq
changed=$(jq -c '.max_authorized_credits = "4"' <<<"$job")
request POST "$base/jobs" "$changed" review-job | jq
request POST "$base/jobs" "$job" review-other-job | jq

request GET "$base/jobs/$job_id" | jq
request GET "$base/jobs?project_id=unfiled&limit=10" | jq
request GET "$base/credits/balance" | jq
```

The first request and matching replay both return `202` with the same `job_id`, status `ACCEPTED`, settlement status `RESERVED`, and `"3"` reserved credits. A changed request under the original key returns `409 IDEMPOTENCY_CONFLICT`. A fresh key returns `409 ACTIVE_JOB_LIMIT`. The job read shows a null `project_id` and `charged_credits`. The wallet now has `"7"` available and `"3"` reserved.

For tenant isolation, send the scratch balance request through the original gateway using a token from that gateway. Expect `403` because that identity has no membership in the scratch organization.

```bash
regular_api=http://127.0.0.1:5001
regular_token=$(curl -fsS -X POST -H 'X-Local-Test: 1' "$regular_api/local/token")
curl -sS -w '\nHTTP %{http_code}\n' \
  -H "Authorization: Bearer $regular_token" "$regular_api$base/credits/balance"
```

### Confirm the database writes

This read-only probe checks the ledger, audit, reservation, and immutable acceptance evidence without printing the HMAC or creative input.

```bash
docker --context default exec -i filmassets1b-postgres-1 \
  psql -X -v ON_ERROR_STOP=1 -U film_local -d film_local \
  -v org_id="$org" -v job_id="$job_id" <<'SQL'
SELECT l.kind, l.available_delta, l.reserved_delta, a.action AS audit_action
FROM credit_ledger l
LEFT JOIN admin_audit a
  ON a.target_type = 'credit_grant' AND a.target_id = l.id::text
WHERE l.org_id = :'org_id'
ORDER BY l.id;

SELECT j.status, j.project_id, r.status AS reservation_status,
       r.authorized_amount, j.pricing_version,
       j.billing_details->>'max_credits' AS snapshot_max_credits,
       j.original_input IS NOT NULL AS original_input_captured,
       j.digest_key_version, length(j.request_digest) AS digest_length,
       j.last_dispatch_at
FROM jobs j
JOIN credit_reservations r ON r.job_id = j.id AND r.org_id = j.org_id
WHERE j.org_id = :'org_id' AND j.id = :'job_id';
SQL
```

Expect exactly one `GRANT` row with deltas `+10/0` and audit action `CREDIT_GRANT`, and one `RESERVE` row with deltas `-3/+3`. The job should have one `RESERVED` hold of `3`, snapshot max credits `"3"`, a 64-character digest, and a null project and dispatch timestamp with dispatch paused. With dispatch enabled, the timestamp records a successful send when its acknowledgment is still current. A failed send can leave it null even though admission returned `202`. Scheduled repair can send the same job ID while it is eligible. Pricing and digest key versions are `1` on the default fixtures.

A newly admitted job shows `original_input_captured = t`. This private database snapshot keeps the script and style as submitted, along with the selected voice, model and effective generation parameters. API job responses omit the snapshot. Repeating a matching request keeps the first submission's snapshot. Rows created before this feature may show `f`.

## Verify the recycle bin and WAV access

The walkthrough project has no associated jobs, so it can be trashed and restored independently of the accepted job.

```bash
request PATCH "$project_path" '{"name":"API review renamed"}' | jq
request DELETE "$project_path"
request GET "$project_path" | jq
request GET "$base/recycle-bin/projects" | jq
request POST "$project_path/restore"
request GET "$project_path" | jq
```

Expect `200` for rename, `204` for trash, `404` for the ordinary read during trash, and an entry with `status: "TRASHED"` and a `purge_after` 15 days after `trashed_at`. Restore returns `204` and the project becomes `ACTIVE`. For a project with a nonterminal original job, a trash request returns `409 PROJECT_HAS_ACTIVE_JOBS`. A purge request on a trashed project or asset returns `202` and closes restoration. For an expendable local resource, run `scripts/local tick` after requesting purge. Expect the purge-pending entry to disappear from the recycle bin once physical cleanup is verified. Retain the original job request and idempotency key to verify a matching replay returns the same financial history after erasure.

### Download an original WAV from the emulator

The historical seed supplies asset metadata for the regular `5001` identity. Select an active audio asset and sign its original WAV. A newly admitted scratch job has no asset. The signer can return `200` for a fixture whose object has yet to be uploaded.

Run this block in the second terminal after the walkthrough. It uses a subshell so the scratch token and organization variables remain available afterward.

```bash
(
  set -e
  api=http://127.0.0.1:5001
  refresh_token
  fixture_org=$(request GET /v1/me | jq -er .org_id)
  fixture_base="/v1/orgs/$fixture_org"
  asset_id=$(request GET "$fixture_base/assets?limit=10" | jq -er '.items[0].id')
  request GET "$fixture_base/assets/$asset_id" | jq
  signed=$(request GET "$fixture_base/assets/$asset_id/url" | jq -er .url)

  curl -fsS --cacert .phase1b/emulator-home/.aws/emulator/9297/ca.pem \
    --range 0-3 -w '%{stderr}HTTP %{http_code}\n' "$signed"
)
```

Expect `RIFF` in the emulator's `206` response. The API bearer token stays with the API request. The signed URL expires after five minutes.

If the range request returns `404` for a **seeded** asset, stage the repository's synthetic WAV temporarily. In the subshell above, insert the following block after `signed=...` and before `curl`. The conditional upload preserves any object that already exists. The exit trap removes a WAV created by this probe. The probe checks delivery of the WAV header. The historical asset's metadata belongs to its scenario.

```bash
fixture_object() {
  env -i PATH="$PATH" PROVIDER_MODE=mock LIVE_GENERATION_ENABLED=false \
    NODE_EXTRA_CA_CERTS="$PWD/.phase1b/emulator-home/.aws/emulator/9297/ca.pem" \
    REVIEW_WAV_URL="$signed" REVIEW_WAV_ACTION="$1" node --input-type=module <<'JS'
import { readFile } from "node:fs/promises";
import { Bucket, clients, localUrl } from "./backend/local/services.mjs";

const url = new URL(localUrl(process.env.REVIEW_WAV_URL));
const prefix = "/" + Bucket + "/";
if (!url.pathname.startsWith(prefix)) throw Error("Unexpected fixture bucket");
const Key = decodeURIComponent(url.pathname.slice(prefix.length));
if (!/^org\/[a-f0-9-]+\/jobs\/[a-f0-9-]+\/attempts\/[a-f0-9-]+\/original\.wav$/.test(Key))
  throw Error("Unexpected fixture key");
const { s3 } = await clients();
try {
  if (process.env.REVIEW_WAV_ACTION === "remove") {
    await s3.deleteObject({ Bucket, Key });
  } else {
    try {
      await s3.putObject({
        Bucket, Key, Body: await readFile("backend/local/tone.wav"),
        ContentType: "audio/wav", IfNoneMatch: "*",
      });
      console.log("created");
    } catch (error) {
      if (error.$metadata?.httpStatusCode !== 412) throw error;
      console.log("existing");
    }
  }
} finally {
  s3.destroy();
}
JS
}

created=$(fixture_object stage)
if [[ "$created" == created ]]; then trap 'fixture_object remove' EXIT; fi
```

After trashing an owned scratch asset, a new signing request returns `404`. The local harness also checks emulator ranged reads, checksums, and cleanup with its own fixtures. [Local acceptance suite](../LOCAL_DEVELOPMENT.md)

## Verify a completed mock job

Use the same scratch gateway, job payload, and token functions from the walkthrough. For a fresh full run, set `review_dispatch=true` before starting the scratch gateway and repeat the walkthrough with a fresh review port. For a job already accepted while dispatch was paused, `LOCAL_DISPATCH_ENABLED=true scripts/local tick` can repair dispatch before the original deadline. A tick also processes any due local maintenance. Start a fresh scratch run if the older job is already terminal.

```bash
LOCAL_MOCK_WORKER_ENABLED=true scripts/local poll
refresh_token
request GET "$base/jobs/$job_id" | jq
request GET "$base/credits/balance" | jq
```

The poll handles up to one main queue delivery per invocation. If it processed another job, repeat the poll and check your job again. For the walkthrough input, completion settles two of the three reserved credits and leaves eight available and zero reserved after the ten-credit grant. `GET /jobs/{jobId}` returns `charged_credits: "2"`. An idempotent replay of `POST /jobs` returns `status: "COMPLETED"` and `settlement_status: "SETTLED"` with the original `job_id`.

### Read status and balance together

| Job status | What the client can rely on |
|---|---|
| `ACCEPTED` | The job and its credit hold are durable. The queue send can still require repair. |
| `PROCESSING` | A Worker owns a leased attempt. The hold remains reserved. |
| `RECONCILING` | Settlement is pending while the Worker checks for a recoverable result. A tick can verify a complete checkpoint before the fixed deadline. |
| `COMPLETED` | A verified WAV asset is published. `charged_credits` reports the final amount. |
| `FAILED` | No asset is published for this job. Read `safe_error_code` and the current wallet. A matching replay returns `settlement_status: "RELEASED"` for a released hold. |

Job responses report the original hold in `reserved_credits`. The wallet endpoint reports the sum of current holds in `reserved`. `charged_credits` is null until successful settlement.

### Download the generated WAV

```bash
asset=$(request GET "$base/assets?project_id=unfiled" |
  jq -ec --arg job "$job_id" '.items[] | select(.job_id == $job)')
jq . <<<"$asset"
asset_id=$(jq -er .id <<<"$asset")
signed=$(request GET "$base/assets/$asset_id/url" | jq -er .url)
curl -fsS --cacert .phase1b/emulator-home/.aws/emulator/9297/ca.pem \
  --range 0-3 -w '%{stderr}HTTP %{http_code}\n' "$signed"
unset signed
```

Expect one asset for the job and a `206` response containing `RIFF`. The local mock uses mono, 8 kHz, 16-bit PCM. For the exact text in this guide, the WAV metadata reports `"440"` milliseconds and `"7084"` bytes. The signed URL expires after five minutes. Use the URL directly with the emulator CA.

### Verify purge and replay

Use the generated scratch asset from the previous step. This intentionally removes its original WAV. The maintenance tick can also process other due local recycle-bin items.

```bash
request DELETE "$base/assets/$asset_id"
request GET "$base/recycle-bin/assets" | jq --arg id "$asset_id" '.items[] | select(.id == $id)'
request GET "$base/assets/$asset_id/url" | jq
request POST "$base/assets/$asset_id/purge"
request POST "$base/assets/$asset_id/restore" | jq
scripts/local tick
refresh_token
request GET "$base/assets/$asset_id" | jq
request GET "$base/recycle-bin/assets" | jq --arg id "$asset_id" '[.items[] | select(.id == $id)]'
request POST "$base/jobs" "$job" review-job | jq
request GET "$base/credits/balance" | jq
```

Expect `204` on trash, a recycle-bin entry with a 15-day `purge_after`, `404` for a new signing request, and `202` for the purge request. Restore returns `409 INVALID_STATE` after purge is requested. After verified cleanup, the asset detail returns `404`, the recycle-bin filter returns `[]`, and PostgreSQL clears the original and normalized inputs. The original job ID and `COMPLETED`/`SETTLED` replay survive the purge, and the wallet remains at eight available and zero reserved. If the item is still `PURGE_PENDING`, inspect the tick’s `purge.deferred` count and retry after the local storage issue is resolved.

### Verify dead-letter recovery with isolated fixtures

```bash
pnpm --dir backend test:phase3 -t 'DLQ retains failed deliveries'
```

This case creates its own database and emulator queue. Its assertions cover an active lease, a database failure before acknowledgment, redelivery and one refund, preservation of unknown provider expense, and duplicate and malformed deliveries.

Stop the scratch gateway with Ctrl+C when done. The main gateway remains available on port `5001`.

## Verify Gemini TTS with the emulator

The same estimate and job routes accept `model: "gemini-3.8-flash-tts"` and `input.voice_id: "Kore"` when the Gemini fixture is enabled. Estimates and admission can run locally before any provider call. Only the job-scoped Worker command uses the configured Gemini key. Keep the main API and Worker on mocks for routine development.

From the repository root, run these setup commands against the running marked local stack. Use an unused scratch port and substitute it in each terminal. The isolated generation queue and DLQ keep the exercise separate from the normal mock queue.

```bash
review_port=5037
pnpm --dir backend bundle:lambda
scripts/local migrate
scripts/local gemini-on
scripts/local gemini-queue "$review_port"
docker --context default exec -it \
  -e REVIEW_PORT="$review_port" \
  -e LOCAL_DISPATCH_ENABLED=true \
  -e LOCAL_GENERATION_QUEUE_NAME="film-local-gemini-$review_port-generation" \
  -e COGNITO_ISSUER="http://127.0.0.1:$review_port" \
  filmassets1b-api-1 node --input-type=module -e '
    import { gateway } from "./local/gateway.mjs";
    await gateway(Number(process.env.REVIEW_PORT), "0.0.0.0");
  '
```

In the second terminal, use the [scratch account setup](#open-a-fresh-personal-organization-for-the-walkthrough) for the same port, then [grant ten credits](#grant-credits-as-a-platform-admin). Use that terminal's `request` helper to quote and admit the job.

```bash
input='{"service":"tts","model":"gemini-3.8-flash-tts","input":{"text":"The emulator sound check is complete.","voice_id":"Kore"}}'
quote=$(request POST "$base/estimates" "$input")
body=$(jq -c --arg credits "$(jq -er .max_credits <<<"$quote")" \
  '. + {max_authorized_credits:$credits}' <<<"$input")
job_key=gemini-emulator-verification
job=$(request POST "$base/jobs" "$body" "$job_key")
job_id=$(jq -er .job_id <<<"$job")
jq . <<<"$job"
request GET "$base/credits/balance" | jq
```

For that input, the local fixture estimates two credits and reserves three. Expect HTTP 202, `ACCEPTED`, and a wallet with seven available and three reserved credits. The Worker call below is paid and requires its own explicit allowance. It reads only the Gemini key from `backend/.env`. Replace the displayed ceiling if a different ceiling is authorized. The December rate card does not apply from January 1, 2027.

```bash
scripts/local poll-gemini "$review_port" "$job_id" 160000
scripts/local gemini-off
refresh_token
request GET "$base/jobs/$job_id" | jq
request GET "$base/credits/balance" | jq
request POST "$base/jobs" "$body" "$job_key" | jq
```

Expect the same job ID and `SETTLED` on replay for a successful job. The final charge depends on measured duration and cannot exceed three credits. Use the [WAV download steps](#download-the-generated-wav) with the Gemini asset. The reference run saw 24 kHz mono 16-bit PCM, a 2.180-second WAV, HTTP 200 for the full signed download, and HTTP 403 for the same path without its signature. The scratch S3 prefix had exactly `original.wav` and `manifest.json`. The [Phase 4 evidence](plans/phase-4-gemini-tts.md#signed-api-and-emulator-evidence) records the PostgreSQL, queue, and storage checks.

To inspect the existing reference job without generating again, use the scratch account setup at port 5037 and run only the following reads and the WAV download steps.

```bash
job_id=d5ad1352-1123-4d4b-8f01-00159f0a399b
request GET "$base/jobs/$job_id" | jq
request GET "$base/credits/balance" | jq
```

The reference job returned `COMPLETED` with three charged credits. Its wallet had seven available and zero reserved.

## Route reference

In this table, `{org}` means `/v1/orgs/{orgId}`. Use `Authorization: Bearer <access_token>` for all `/v1` routes. The local `POST /local/token` endpoint takes `X-Local-Test: 1`. The infrastructure uses verified access tokens for deployed API traffic.

| Operation | Method and path | Successful response |
|---|---|---|
| Liveness | `GET /health` | `200` |
| Profile and organizations | `GET /v1/me`, `GET /v1/orgs` | `200` |
| List, create projects | `GET {org}/projects`, `POST {org}/projects` with `name` | `200`, `201` |
| Read, rename, trash project | `GET/PATCH/DELETE {org}/projects/{projectId}`. PATCH takes `name`. | `200`, `200`, `204` |
| Archive, unarchive, restore, request project purge | `POST {org}/projects/{projectId}/archive`, `/unarchive`, `/restore`, `/purge` | `204` except purge `202` |
| Recycle bin | `GET {org}/recycle-bin/projects` or `{org}/recycle-bin/assets` | `200` |
| List and read jobs | `GET {org}/jobs`, `GET {org}/jobs/{jobId}` | `200` |
| Estimate and admit | `POST {org}/estimates`, `POST {org}/jobs`. Job admission requires `Idempotency-Key`. | `200`, `202` |
| List and read assets | `GET {org}/assets`, `GET {org}/assets/{assetId}` | `200` |
| Rename and trash asset | `PATCH/DELETE {org}/assets/{assetId}`. PATCH takes `title`. | `200`, `204` |
| Restore, request asset purge | `POST {org}/assets/{assetId}/restore` or `/purge` | `204`, `202` |
| Sign original WAV | `GET {org}/assets/{assetId}/url` | `200` |
| Credit balance | `GET {org}/credits/balance` | `200` |
| Grant credits | `POST /v1/admin/orgs/{orgId}/credits/grants` with `credits`, `reason`, and `Idempotency-Key` | `200` |
| Change account status | `PATCH /v1/admin/accounts/{kind}/{id}` with `active` and `reason`. Kind is `users` or `organizations`. | `204` |

Project, job, asset and recycle-bin lists use `limit` (default 30, range 1–100) and `cursor`. Follow `next_cursor` with the same filters until it is null. Job and asset lists, including the asset recycle bin, accept a UUID `project_id` filter or `project_id=unfiled`. Credit counts, credit authorizations and byte counts use decimal strings. The job and grant endpoints require an idempotency key of 1–200 characters using letters, digits, `.`, `_`, `:`, or `-`. Reuse the key and request for retries. Use a new key for a new operation.

### Diagnose a failed request

Express errors include `error.code`, `error.message`, and `error.request_id`. The response header `X-Request-Id` correlates a request with server diagnostics. The signed gateway can return an empty `401` or `403` before Express receives a request.

| Result | What to check |
|---|---|
| `400 INVALID_REQUEST` | Check UUIDs, request JSON, decimal strings such as `"10"`, and any required idempotency header. |
| `401` | Mint a fresh token from the gateway receiving the request. |
| `403` | Check active organization membership or the platform-admin role for admin routes. |
| `404 NOT_FOUND` | Check the resource's organization and lifecycle state. A trashed asset cannot obtain a new WAV URL. |
| `409 ESTIMATE_CHANGED` | Read `error.estimate` and obtain authorization for its `max_credits` before resubmitting. |
| `409 ACTIVE_JOB_LIMIT` or `RECONCILING_JOB_LIMIT` | Check the organization's job list. The default caps are one active job and two separately counted reconciling jobs. Start a fresh scratch issuer for another admission walkthrough. |
| `409 IDEMPOTENCY_CONFLICT` | Compare the request with the operation originally associated with the key. |
| `503` | Verify the local database and mock configuration. `REPLAY_KEY_UNAVAILABLE` means the job's historical key is unavailable. Preserve its keyring to retain replay verification. |

Inspect `backend/tests/phase3/admission.test.ts` for scenarios that need a PostgreSQL transaction or fixture state, including concurrent admission, rollback, reconciliation limits and replay after simulated erasure. Run `pnpm --dir backend test:phase3` against the running marked stack to exercise those cases and the Worker, storage and purge regressions. [Phase 3 admission tests](../backend/tests/phase3/admission.test.ts)
