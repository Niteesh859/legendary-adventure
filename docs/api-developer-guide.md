# API developer guide

Use this guide to call the bundled API locally and verify what it commits to PostgreSQL. The walkthrough covers signed authentication, tenant and project access, mock estimates, manual credit grants, job admission, and replay. The machine-readable contract defines the exact request and response schemas. [OpenAPI contract](openapi.yaml)

The current milestone admits jobs and can send their IDs to the local generation queue. A newly admitted job holds credits until a later Worker transition or until the maintenance sweep closes an overdue admission and refunds it. Use an existing WAV fixture to exercise asset download. Provider execution, WAV settlement, and physical purge are later milestones. [Phase 3 plan](plans/phase-3.md)

## Start the local API

Run these commands from the repository root with Bash, `curl`, `jq`, Docker Compose, Node 26.14.0, and pnpm 11.25.0. The local stack uses PostgreSQL 17.7, the AWS Emulator, and mock prices. [Local environment setup](../LOCAL_DEVELOPMENT.md)

```bash
pnpm --dir backend install --frozen-lockfile
scripts/local up
curl -fsS http://127.0.0.1:5001/health
curl -sS -o /dev/null -w 'Unauthenticated profile HTTP %{http_code}\n' \
  http://127.0.0.1:5001/v1/me
```

Expect `{"status":"ok"}` and HTTP `401`. The walkthrough uses the default paused dispatch setting. For a queue verification run, see the dispatch section of the local development guide. The API on port `5000` serves the standalone Express development entry point. Use port `5001` for authenticated requests to the bundled API.

If you also want to test WAV signing with the historical fixtures, run `scripts/local seed-scenarios` now on an empty local application database. An already seeded database is ready for that check. The seed refuses an occupied database. Use the scratch admission walkthrough on any running local stack.

### Open a fresh personal organization for the walkthrough

Use a second gateway so you can exercise the credit and active-job limits even if your regular local account already has an accepted job. The commands use the same database and emulator. A different local JWT issuer gives the scratch account its own user, organization, and wallet. The scratch records persist for review.

In one terminal, start the scratch gateway inside the local API container. Leave this terminal open.

```bash
review_port=5019
docker --context default exec -it \
  -e REVIEW_PORT="$review_port" \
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
       j.digest_key_version, length(j.request_digest) AS digest_length,
       j.last_dispatch_at
FROM jobs j
JOIN credit_reservations r ON r.job_id = j.id AND r.org_id = j.org_id
WHERE j.org_id = :'org_id' AND j.id = :'job_id';
SQL
```

Expect exactly one `GRANT` row with deltas `+10/0` and audit action `CREDIT_GRANT`, and one `RESERVE` row with deltas `-3/+3`. The job should have one `RESERVED` hold of `3`, snapshot max credits `"3"`, a 64-character digest, and a null project and dispatch timestamp with dispatch paused. When mock dispatch is enabled, a successful send records the dispatch timestamp before the admission response. Pricing and digest key versions are `1` on the default fixtures.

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

Expect `200` for rename, `204` for trash, `404` for the ordinary read during trash, and an entry with `status: "TRASHED"` and a `purge_after` 15 days after `trashed_at`. Restore returns `204` and the project becomes `ACTIVE`. For a project with a nonterminal original job, a trash request returns `409 PROJECT_HAS_ACTIVE_JOBS`. A purge request on a trashed project or asset returns `202` and closes restoration. Use that request only on a scratch resource you intend to make unrestorable.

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

Stop the scratch gateway with Ctrl+C when done. The main gateway remains available on port `5001`.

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

Inspect `backend/tests/phase3/admission.test.ts` for scenarios that need a PostgreSQL transaction or fixture state, including concurrent admission, rollback, reconciliation limits and replay after simulated erasure. Run `pnpm --dir backend test:phase3` against the running marked stack to exercise those cases. [Phase 3 admission tests](../backend/tests/phase3/admission.test.ts)
