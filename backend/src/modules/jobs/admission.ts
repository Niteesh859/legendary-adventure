import type { PoolClient } from "pg";
import { ApiError } from "../../common/api-error.js";
import { checkedPrice, estimateCredits } from "../pricing/estimate.js";
import {
  normalizeRequest,
  type AdmissionRequest,
  type EstimateRequest,
  type OriginalGenerationInput,
} from "./contracts.js";
import {
  equalDigest,
  requestDigest,
  type AdmissionSettings,
  type DigestKeys,
  type JobIdentity,
} from "./replay.js";

export type AdmissionConfig = {
  settings: AdmissionSettings;
  digests: DigestKeys;
};

async function requireActiveProject(
  db: PoolClient,
  org: string,
  project?: string,
) {
  if (!project) return;
  const result = await db.query<{ status: string }>(
    "SELECT status FROM projects WHERE org_id=$1 AND id=$2 AND status <> 'DELETED' FOR SHARE",
    [org, project],
  );
  if (!result.rowCount)
    throw new ApiError(404, "NOT_FOUND", "Resource not found");
  if (result.rows[0].status !== "ACTIVE")
    throw new ApiError(409, "PROJECT_NOT_ACTIVE", "Project must be active");
}

async function priceRequest(db: PoolClient, request: EstimateRequest) {
  const result = await db.query(
    `SELECT r.id,r.model,r.provider,p.version,p.credits_per_unit::text,p.output_ms_per_input_token,
            p.provider_cost_micro_usd_per_unit::text,p.estimation_policy
     FROM pricing_rules r JOIN pricing_rule_ledger p ON p.pricing_rule_id=r.id
     WHERE r.service=$1 AND r.model=$2 AND r.provider IN ('mock','gemini') AND r.enabled
       AND r.billing_unit='PER_OUTPUT_MINUTE' AND p.created_at <= statement_timestamp()
     ORDER BY p.version DESC LIMIT 1`,
    [request.service, request.model],
  );
  const price = checkedPrice(result.rows[0]);
  return { price, ...estimateCredits(request.input, price) };
}

export async function estimateJob(
  db: PoolClient,
  org: string,
  request: EstimateRequest,
) {
  await requireActiveProject(db, org, request.project_id);
  return (await priceRequest(db, request)).quote;
}

export async function admitJob(
  db: PoolClient,
  identity: JobIdentity,
  submitted: AdmissionRequest,
  { digests, settings }: AdmissionConfig,
) {
  const { org, user, key } = identity;
  const request = {
    ...normalizeRequest(submitted),
    max_authorized_credits: submitted.max_authorized_credits,
  };
  // All job transitions affecting admission counts must also take the org lock.
  const existing = (
    await db.query<{
      job_id: string;
      status: string;
      reserved_credits: string;
      settlement_status: string | null;
      request_digest: string;
      digest_key_version: number;
    }>(
      `SELECT j.id AS job_id,j.status,j.reserved_credits::text,c.status AS settlement_status,
            j.request_digest,j.digest_key_version
     FROM jobs j LEFT JOIN credit_reservations c ON c.job_id=j.id AND c.org_id=j.org_id
     WHERE j.org_id=$1 AND j.requested_by=$2 AND j.idempotency_key=$3`,
      [org, user, key],
    )
  ).rows[0];
  if (existing) {
    const { request_digest, digest_key_version, ...response } = existing;
    const digest = requestDigest(
      digests,
      digest_key_version,
      identity,
      request,
    );
    if (!equalDigest(request_digest, digest))
      throw new ApiError(
        409,
        "IDEMPOTENCY_CONFLICT",
        "Key already used for a different request",
      );
    if (!response.settlement_status)
      throw new ApiError(
        503,
        "RESERVATION_UNAVAILABLE",
        "Reservation is unavailable",
      );
    return { response, newlyAccepted: false };
  }

  await requireActiveProject(db, org, request.project_id);
  const { active, reconciling } = (
    await db.query<{ active: boolean; reconciling: number }>(
      `SELECT EXISTS (SELECT 1 FROM jobs WHERE org_id=$1 AND status IN ('ACCEPTED','PROCESSING')) AS active,
            (SELECT count(*)::int FROM (SELECT 1 FROM jobs WHERE org_id=$1 AND status='RECONCILING' LIMIT $2) pending) AS reconciling`,
      [org, settings.MAX_RECONCILING_JOBS_PER_ORG],
    )
  ).rows[0];
  if (active)
    throw new ApiError(
      409,
      "ACTIVE_JOB_LIMIT",
      "An active generation already exists",
    );
  if (reconciling >= settings.MAX_RECONCILING_JOBS_PER_ORG)
    throw new ApiError(
      409,
      "RECONCILING_JOB_LIMIT",
      "Too many jobs are reconciling",
    );

  const { price, quote, snapshot, generationParameters } = await priceRequest(
    db,
    request,
  );
  const provider = await db.query<{ enabled: boolean }>(
    price.provider === "mock"
      ? "SELECT lock_mock_provider() AS enabled"
      : "SELECT lock_generation_provider('gemini') AS enabled",
  );
  if (!provider.rows[0].enabled)
    throw new ApiError(
      503,
      "PROVIDER_UNAVAILABLE",
      "Generation is unavailable",
    );

  if (BigInt(quote.max_credits) > BigInt(request.max_authorized_credits))
    throw new ApiError(
      409,
      "ESTIMATE_CHANGED",
      "Current estimate exceeds credit authorization",
      { estimate: quote },
    );

  const digest = requestDigest(digests, digests.current, identity, request);
  const original: OriginalGenerationInput = {
    schema_version: 1,
    text: submitted.input.text,
    style: submitted.input.style ?? null,
    voice_id: submitted.input.voice_id,
    model_id: price.model,
    parameters: generationParameters,
  };
  const { job_id } = (
    await db.query<{ job_id: string }>(
      `INSERT INTO jobs
       (org_id,project_id,requested_by,service,normalized_input,original_input,request_digest,digest_key_version,
        idempotency_key,pricing_rule_id,pricing_version,reserved_credits,max_authorized_credits,
        billing_details,dispatch_deadline)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,clock_timestamp()+make_interval(mins => $15))
     RETURNING id AS job_id`,
      [
        org,
        request.project_id ?? null,
        user,
        request.service,
        request.input,
        original,
        digest,
        digests.current,
        key,
        price.id,
        price.version,
        quote.max_credits,
        request.max_authorized_credits,
        snapshot,
        settings.JOB_DISPATCH_DEADLINE_MINUTES,
      ],
    )
  ).rows[0];
  const result = await db.query<{ reserved: boolean }>(
    "SELECT reserve_job_credits($1,$2) AS reserved",
    [job_id, org],
  );
  if (!result.rows[0].reserved)
    throw new ApiError(
      409,
      "INSUFFICIENT_CREDITS",
      "Insufficient available credits",
    );

  return {
    newlyAccepted: true,
    response: {
      job_id,
      status: "ACCEPTED",
      settlement_status: "RESERVED",
      reserved_credits: quote.max_credits,
    },
  };
}
