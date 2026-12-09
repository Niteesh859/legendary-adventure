# Phase 4 deployed dev acceptance

Target the operator-designated AWS dev account ending in `1846` in `ap-southeast-2`. The operator runs every live step. Use the approved development database branch and a dedicated Cognito test account. Keep production configuration and data out of the exercise. The dev preview uses the existing API Lambda, Worker Lambda, main queue, DLQ, Scheduler and private bucket.

## Prepare and deploy without spending

Complete the [dev account and toolkit preflight](../infra/README.md#operator-preflight-in-the-dev-account) and retain the last deployed CDK assembly. Confirm the active Google AI Studio project, tier, RPM, TPM and RPD. Record the approved monthly application cap in integer micro-USD independently of the Google console cap. The published December exposure bound for one request is 151,552 micro-USD. Revalidate current rates before approving a request. [Provider spike record](provider-spikes.md)

The operator confirmed that the Google console cap is configured and placed the PostgreSQL monthly cap on hold. The paid dev acceptance section stays pending until the operator resumes and supplies an application limit.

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

In psql connected as the dev migration owner, set `cap` to the approved monthly limit in micro-USD before executing this transaction.

```sql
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

Use the [API request shapes](api-developer-guide.md#verify-gemini-tts-with-the-emulator) with the dev API Gateway URL and Cognito **access** tokens. Call `GET /v1/me` for a dedicated administrator and a separate test customer. If the administrator needs initial bootstrap, use the migration-owner psql session. Set `admin_user_id` to the verified administrator's returned `id`, then run the following statements and confirm the returned row is active. An existing inactive row is an explicit revocation that requires operator review.

```sql
INSERT INTO platform_admins(user_id)
VALUES (:'admin_user_id') ON CONFLICT DO NOTHING;
SELECT user_id, is_active FROM platform_admins WHERE user_id = :'admin_user_id';
```

Use the administrator token to issue the audited manual grant to the customer's organization. Use the customer token to quote and submit one short synthetic line. Record the job UUID, HTTP 202, the PostgreSQL reservation and the acknowledged dispatch before authorizing it for execution.

Use the output lookup `film_output` from the [dev wiring guide](../infra/README.md#verify-dev-wiring). Set `job_id` to the admitted UUID and `ceiling` to the separately approved micro-USD ceiling. Set the selected job first, then enable the global flag. An early disabled delivery may already have been acknowledged. A single new SQS wake-up after authorization is safe because the job's attempt fence is authoritative.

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

## Pause and roll back

```bash
aws ssm put-parameter --name /film-assets/dev/config/live-generation-enabled \
  --type String --value false --overwrite
aws ssm put-parameter --name /film-assets/dev/config/gemini-preview-job \
  --type String --value disabled --overwrite
```

Verify both values via SSM metadata and value readback for these two nonsecret settings. Pause the Gemini provider in PostgreSQL if continued admission is unsuitable. An already submitted request can complete or enter reconciliation. Keep the Worker running through recovery when healthy. If infrastructure is failing, disable the main mapping using its UUID from `list-event-source-mappings`, preserve queues and ledgers, and restore the last reviewed bundle or deploy with `FILM_ASSETS_PHASE4_DEV_PREVIEW=false`. Retain the database and bucket. Review remaining held jobs before reenabling.
