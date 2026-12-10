# Phase 4 deployed dev acceptance

Target the operator-designated AWS dev account ending in `1846` in `ap-southeast-2`. The operator runs every live step. Use the approved development database branch and a dedicated Cognito test account. Keep production configuration and data out of the exercise. The dev preview uses the existing API Lambda, Worker Lambda, main queue, DLQ, Scheduler and private bucket.

## Prepare and deploy without spending

Complete the [dev account and toolkit preflight](../infra/README.md#operator-preflight-in-the-dev-account) and retain the last deployed CDK assembly. Confirm the active Google AI Studio project, tier, RPM, TPM and RPD. Record the approved monthly application cap in integer micro-USD independently of the Google console cap. The published December exposure bound for one request is 151,552 micro-USD. Revalidate current rates before approving a request. [Provider spike record](provider-spikes.md)

The operator confirmed that the Google console cap is configured and approved a default PostgreSQL cap of USD 10 per UTC month for deployed dev. Apply the default during dev setup when the operator resumes paid acceptance. The per-job smoke ceiling and permission to enable paid generation are separate.

On a first deployment, run the [baseline wiring deployment](../infra/README.md#bootstrap-and-deploy-dev) with `FILM_ASSETS_PHASE4_DEV_PREVIEW=false`. Wait for the stack to create the runtime KMS key and leave both queue mappings disabled. Prepare the database and parameters below before redeploying with the preview enabled.

On the approved isolated dev database, use the direct migration URL and a schema-owner role. Provision a non-owner login named `film_runtime` using the provider's role management UI or your approved role procedure. Supply the direct URL as `PHASE4_DEV_MIGRATION_URL` in a private terminal. Enter the verified database name as `PHASE4_DEV_DB_NAME` and direct endpoint hostname as `PHASE4_DEV_DB_HOST`.

```bash
(
  cd backend
  node --import tsx --input-type=module <<'JS'
  import { readFile } from "node:fs/promises";
  import { drizzle } from "drizzle-orm/node-postgres";
  import { migrate } from "drizzle-orm/node-postgres/migrator";
  import { createPool } from "./src/database/client.ts";
  const url = new URL(process.env.PHASE4_DEV_MIGRATION_URL);
  if (url.hostname !== process.env.PHASE4_DEV_DB_HOST ||
      decodeURIComponent(url.pathname.slice(1)) !== process.env.PHASE4_DEV_DB_NAME) {
    throw new Error("Dev migration target does not match the verified endpoint and database");
  }
  const pool = createPool(url.href);
  try {
    const { rows } = await pool.query(
      "SELECT current_database() AS name, to_regrole('film_runtime') IS NOT NULL AS runtime_role"
    );
    if (rows[0].name !== process.env.PHASE4_DEV_DB_NAME || !rows[0].runtime_role)
      throw new Error("Unexpected database or missing film_runtime role");
    await migrate(drizzle(pool), { migrationsFolder: "./drizzle" });
    await pool.query(await readFile("./scripts/runtime-grants.sql", "utf8"));
  } finally {
    await pool.end();
  }
JS
)
```

Apply the migration before deploying the preview bundles. Inspect the Drizzle migration journal and confirm that the runtime role can execute the granted functions. Keep additive migrations in place if the application is rolled back. Recover a failed migration by inspecting the migration journal and applying a reviewed forward fix on the dev branch.

Use SecureString parameters with the stack's `RuntimeSecretsKeyArn`. Populate `/film-assets/dev/secrets/database-url` with the pooled URL for `film_runtime`, `/film-assets/dev/secrets/job-digest/keyring` with the versioned `{"current":1,"keys":{"1":"…"}}` format using a cryptographically generated 32-byte hex value, and `/film-assets/dev/secrets/gemini-api-key` with the approved dev key. Preserve historical digest versions for replay. Use Parameter Store in a private operator session. Verify names and value types without printing secret values.

```bash
export FILM_ASSETS_STAGE=dev FILM_ASSETS_PHASE4_DEV_PREVIEW=true
test "$(aws sts get-caller-identity --query Account --output text)" = "$FILM_ASSETS_ACCOUNT" || exit 1
test "$AWS_REGION" = ap-southeast-2 || exit 1
pnpm --dir infra synth
pnpm --dir infra exec cdk --app cdk.out diff FilmAssets-dev \
  --toolkit-stack-name FilmAssetsDevToolkit
pnpm --dir infra exec cdk --app cdk.out deploy FilmAssets-dev \
  --toolkit-stack-name FilmAssetsDevToolkit --require-approval broadening
```

The dev preview enables both queue mappings with batch size one and max concurrency two, and activates the existing 15-minute Scheduler. Both the global SSM flag and selected-job setting default to disabled. The Worker may list the dedicated bucket for inventory and inspect its versioning state. API S3 access remains limited to original WAV reads for URL signing.

## Run one separately approved dev job

On the dev database, seed the reviewed Gemini preview rule with the validated prebuilt voice and current versioned provider rate card, enable its provider control and set the approved current UTC monthly budget before admission. These operator SQL steps use the same integer credit defaults as the [local fixture](../backend/scripts/local-gemini-pricing.ts) and the published rate card effective through December 31, 2026. Review current rates before executing. On an existing rule or budget conflict, inspect the active rule and budget before proceeding. Keep historical holds, balances and attempts.

Run this transaction in psql as the dev migration owner. The default is 10,000,000 micro-USD. Set the psql variable `cap` explicitly before running the block to use a different approved amount.

```sql
\if :{?cap}
\else
\set cap 10000000
\endif
BEGIN;
INSERT INTO pricing_rules (service,provider,model,billing_unit,enabled)
VALUES ('tts','gemini','gemini-3.8-flash-tts','PER_OUTPUT_MINUTE',true)
RETURNING id AS price_id \gset
INSERT INTO pricing_rule_ledger (
  pricing_rule_id,version,credits_per_unit,output_ms_per_input_token,
  provider_cost_micro_usd_per_unit,estimation_policy,reason
) VALUES (:'price_id',1,60,20,0,
  '{"schema_version":1,"voices":["Kore"],"max_input_bytes":256,"max_output_ms":12000,
    "input_credits_per_thousand":"3","input_micro_usd_per_thousand":"0",
    "fixed_fee_credits":"0","fixed_fee_micro_usd":"0","reservation_buffer_bps":2500,
    "gemini":{"input_micro_usd_per_million":"500000","output_micro_usd_per_million":"9000000",
    "valid_until":"2027-01-01T00:00:00Z","max_output_tokens":250}}',
  'Operator approved dev preview policy');
INSERT INTO platform_budgets(month,limit_micro_usd)
VALUES (date_trunc('month',clock_timestamp() AT TIME ZONE 'UTC')::date, :'cap');
INSERT INTO provider_controls(provider,enabled) VALUES ('gemini',true);
COMMIT;
```

### Change or renew the monthly cap

In the same dev psql session, set the approved value in integer micro-USD. This statement creates the current UTC month's row if needed or updates only its limit. Existing committed cost and open holds remain recorded. A lower cap takes effect on the next authorization check and can block new submissions while existing exposure exceeds the new limit. An already authorized request can still finish. The Worker requires a budget row for each new UTC month.

```sql
\set cap 10000000
INSERT INTO platform_budgets (month, limit_micro_usd)
VALUES (date_trunc('month', clock_timestamp() AT TIME ZONE 'UTC')::date, :'cap')
ON CONFLICT (month) DO UPDATE
SET limit_micro_usd = EXCLUDED.limit_micro_usd
RETURNING month, limit_micro_usd, committed_micro_usd, reserved_micro_usd;
```

### Admit the smoke job

Use the [API request shapes](api-developer-guide.md#verify-gemini-tts-with-the-emulator) with the dev API Gateway URL and Cognito **access** tokens. Call `GET /v1/me` for a dedicated administrator and a separate test customer. If the administrator needs initial bootstrap, use the migration-owner psql session. Set `admin_user_id` to the verified administrator's returned `id`, then run the following statements and confirm the returned row is active. An existing inactive row is an explicit revocation that requires operator review.

```sql
INSERT INTO platform_admins(user_id)
VALUES (:'admin_user_id') ON CONFLICT DO NOTHING;
SELECT user_id, is_active FROM platform_admins WHERE user_id = :'admin_user_id';
```

Use the administrator token to issue the audited manual grant to the customer's organization. Use the customer token to quote and submit one short synthetic line. Record the job UUID, HTTP 202, the PostgreSQL reservation and the acknowledged dispatch before authorizing it for execution.

Use the output lookup `film_output` from the [dev wiring guide](../infra/README.md#verify-dev-wiring). Set `admin_token` and `customer_token` in a private shell after Cognito login. This block only admits the job. Keep `live-generation-enabled` set to `false` while running it.

```bash
set -euo pipefail
dev_api=$(film_output ApiUrl)
customer=$(curl -fsS -H "Authorization: Bearer $customer_token" "$dev_api/v1/me")
org_id=$(jq -er .org_id <<<"$customer")
base="$dev_api/v1/orgs/$org_id"
smoke_key=$(node -e 'process.stdout.write(require("node:crypto").randomUUID())')

curl -fsS --json '{"credits":"10","reason":"Phase 4 Sydney acceptance"}' \
  -H "Authorization: Bearer $admin_token" -H "Idempotency-Key: grant-$smoke_key" \
  "$dev_api/v1/admin/orgs/$org_id/credits/grants" | jq -e '.credits == "10"'

input='{"service":"tts","model":"gemini-3.8-flash-tts","input":{"text":"The Sydney sound check is complete.","voice_id":"Kore"}}'
quote=$(curl -fsS --json "$input" -H "Authorization: Bearer $customer_token" "$base/estimates")
body=$(jq -c --arg max "$(jq -er .max_credits <<<"$quote")" \
  '. + {max_authorized_credits:$max}' <<<"$input")
admission_file=$(mktemp "${TMPDIR:-/tmp}/phase4-admission.XXXXXXXX")
admission_status=$(curl -fsS --json "$body" -H "Authorization: Bearer $customer_token" \
  -H "Idempotency-Key: $smoke_key" -o "$admission_file" -w '%{http_code}' "$base/jobs")
test "$admission_status" = 202
job_id=$(jq -er 'select(.status == "ACCEPTED" and .settlement_status == "RESERVED") | .job_id' \
  "$admission_file")
printf 'Admitted job %s\n' "$job_id"
```

Set `ceiling` to the separately approved micro-USD ceiling. Set the selected job first, then enable the global flag. An early disabled delivery may already have been acknowledged. A single new SQS wake-up after authorization is safe because the job's attempt fence is authoritative.

```bash
selection=$(jq -cn --arg id "$job_id" --arg ceiling "$ceiling" \
  '{job_id:$id,max_exposure_micro_usd:$ceiling}')
aws ssm put-parameter --name /film-assets/dev/config/gemini-preview-job \
  --type String --value "$selection" --overwrite
aws ssm put-parameter --name /film-assets/dev/config/live-generation-enabled \
  --type String --value true --overwrite
aws sqs send-message --queue-url "$(film_output GenerationQueueUrl)" \
  --message-body "$(jq -cn --arg id "$job_id" '{schema_version:1,job_id:$id}')"
```

Poll the authenticated job endpoint and read the matching reservation, attempt, wallet and ledger. Confirm one attempt, one terminal settlement, and customer charge at or below authorization. Read the exact asset key and verify private S3 WAV and manifest, SHA-256 integrity, and playback from a fresh signed URL. Record the job's Worker duration and peak memory from its CloudWatch Lambda REPORT and confirm the SQS queue and DLQ dispositions and Scheduler heartbeat. Record returned usage and rate-card expense. Invoice reconciliation is deferred per operator direction. If a timeout or ambiguous result occurs, leave expense evidence for recovery and stop the smoke. A new paid attempt requires separate authorization.

### Readback and pass criteria

Use the same customer token and job UUID. Refresh the token if needed. These commands read the existing job.

```bash
authorization="Authorization: Bearer $customer_token"
curl -fsS -H "$authorization" "$base/jobs/$job_id" | jq -e 'select(.status == "COMPLETED")'
curl -fsS -H "$authorization" "$base/credits/balance" | jq .
asset_id=$(curl -fsS -H "$authorization" "$base/assets?project_id=unfiled" |
  jq -er --arg job "$job_id" '[.items[] | select(.job_id == $job)] |
    select(length == 1) | .[0].id')
download=$(curl -fsS -H "$authorization" "$base/assets/$asset_id/url" | jq -er .url)
wav_file=$(mktemp "${TMPDIR:-/tmp}/film-assets-phase4.XXXXXXXX")
curl -fsS "$download" -o "$wav_file"
sha256sum "$wav_file"
ffprobe -v error -show_entries stream=codec_name,channels,sample_rate,bits_per_sample,duration \
  -of json "$wav_file"
```

In psql on the same dev branch, set the psql variable `job_id` to the admitted UUID. Check the recorded usage, checksum and exact S3 keys without printing creative inputs.

```sql
SELECT j.status, j.last_dispatch_at IS NOT NULL AS dispatched,
       j.original_input IS NOT NULL AS original_input_captured,
       r.status AS reservation, r.authorized_amount, r.settled_amount,
       (SELECT count(*) FROM job_attempts WHERE job_id=j.id) AS attempts,
       t.cost_status, t.usage, t.actual_cost_micro_usd, t.exposure_micro_usd,
       a.bytes, a.checksum_sha256, a.s3_key, t.manifest_s3_key
FROM jobs j
JOIN credit_reservations r ON r.job_id=j.id
LEFT JOIN job_attempts t ON t.id=j.current_attempt_id
LEFT JOIN assets a ON a.job_id=j.id
WHERE j.id=:'job_id';

SELECT kind, available_delta, reserved_delta
FROM credit_ledger WHERE job_id=:'job_id' ORDER BY id;
```

Acceptance requires `COMPLETED`, one attempt, one `RESERVE` and one `SETTLE`, an original input snapshot for the newly admitted job, a charge within the hold, and a WAV whose SHA-256 matches PostgreSQL. Inspect the corresponding Worker REPORT and maintenance heartbeat in CloudWatch and confirm alerts reach the approved recipient. Return the job UUID, nonsecret evidence and quota values. Keep access tokens, signed URLs and script content out of the report. [Lambda log readback](https://docs.aws.amazon.com/lambda/latest/dg/monitoring-cloudwatchlogs-view.html)

## Pause and roll back

```bash
aws ssm put-parameter --name /film-assets/dev/config/live-generation-enabled \
  --type String --value false --overwrite
aws ssm put-parameter --name /film-assets/dev/config/gemini-preview-job \
  --type String --value disabled --overwrite
```

Verify both values via SSM metadata and value readback for these two nonsecret settings. Pause the Gemini provider in PostgreSQL if continued admission is unsuitable. An already submitted request can complete or enter reconciliation. Keep the Worker running through recovery when healthy. If infrastructure is failing, disable the main mapping using its UUID from `list-event-source-mappings`, preserve queues and ledgers, and restore the last reviewed bundle or deploy with `FILM_ASSETS_PHASE4_DEV_PREVIEW=false`. Retain the database and bucket. Review remaining held jobs before reenabling.
