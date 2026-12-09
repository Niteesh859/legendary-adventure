-- Extend the existing fenced job transitions to the validated Gemini provider.
-- Keep function signatures and grants compatible with the Phase 3 runtime.
CREATE OR REPLACE FUNCTION lock_generation_provider(p_provider text) RETURNS boolean
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT COALESCE((SELECT enabled FROM public.provider_controls
                   WHERE provider = p_provider AND p_provider IN ('mock','gemini') FOR SHARE), false);
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION lock_generation_provider(text) FROM PUBLIC;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION claim_mock_dispatch(p_org uuid, p_job uuid, p_cooldown integer)
RETURNS timestamptz LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  candidate public.jobs%ROWTYPE;
  ticket timestamptz;
BEGIN
  IF p_cooldown IS NULL OR p_cooldown NOT BETWEEN 5 AND 900 THEN
    RAISE EXCEPTION 'invalid dispatch cooldown';
  END IF;
  PERFORM 1 FROM public.organizations WHERE id = p_org AND is_active FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO candidate FROM public.jobs WHERE id = p_job AND org_id = p_org;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF candidate.project_id IS NOT NULL THEN
    PERFORM 1 FROM public.projects
      WHERE org_id = p_org AND id = candidate.project_id AND status = 'ACTIVE' FOR SHARE;
    IF NOT FOUND THEN RETURN NULL; END IF;
  END IF;

  PERFORM 1 FROM public.jobs
    WHERE id = p_job AND org_id = p_org AND status = 'ACCEPTED'
      AND current_attempt_id IS NULL AND execution_token IS NULL
      AND dispatch_deadline > clock_timestamp()
      AND (dispatch_retry_after IS NULL OR dispatch_retry_after <= clock_timestamp())
      AND billing_details->>'provider' IN ('mock','gemini') AND billing_details->>'schema_version' = '1'
      AND EXISTS (SELECT 1 FROM public.credit_reservations c WHERE c.job_id = p_job
        AND c.org_id = p_org AND c.status = 'RESERVED')
    FOR UPDATE;
  IF NOT FOUND OR NOT public.lock_generation_provider(candidate.billing_details->>'provider') THEN RETURN NULL; END IF;

  UPDATE public.jobs SET dispatch_retry_after = clock_timestamp() + make_interval(secs => p_cooldown)
    WHERE id = p_job AND org_id = p_org AND dispatch_deadline > clock_timestamp()
    RETURNING dispatch_retry_after INTO ticket;
  RETURN ticket;
END;
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION lock_mock_execution_job(p_job uuid) RETURNS public.jobs
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  job public.jobs%ROWTYPE;
BEGIN
  SELECT org_id, project_id INTO job.org_id, job.project_id FROM public.jobs
    WHERE id = p_job AND billing_details->>'provider' IN ('mock','gemini')
      AND billing_details->>'schema_version' = '1';
  IF NOT FOUND THEN RETURN NULL; END IF;
  PERFORM 1 FROM public.organizations WHERE id = job.org_id FOR UPDATE;
  IF job.project_id IS NOT NULL THEN
    PERFORM 1 FROM public.projects WHERE org_id = job.org_id AND id = job.project_id FOR SHARE;
  END IF;
  SELECT * INTO job FROM public.jobs WHERE id = p_job FOR UPDATE;
  RETURN job;
END;
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION begin_mock_submission(p_job uuid, p_attempt uuid, p_token uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  job public.jobs%ROWTYPE;
  attempt public.job_attempts%ROWTYPE;
  month_start date;
  prior_exposure numeric;
  fail_reason text;
BEGIN
  job := public.lock_mock_execution_job(p_job);
  IF NOT public.mock_owns_execution(job, p_attempt, p_token) THEN RETURN NULL; END IF;

  SELECT * INTO attempt FROM public.job_attempts WHERE id = p_attempt AND job_id = p_job FOR UPDATE;
  IF NOT FOUND OR attempt.phase <> 'PREPARED' OR attempt.estimated_cost_micro_usd IS NULL THEN
    RETURN NULL;
  END IF;
  IF job.dispatch_deadline <= clock_timestamp() THEN
    fail_reason := 'DISPATCH_DEADLINE_EXCEEDED';
  ELSIF NOT EXISTS (
    SELECT 1 FROM public.organizations o JOIN public.memberships m ON m.org_id = o.id
      JOIN public.users u ON u.id = m.user_id
      WHERE o.id = job.org_id AND o.is_active AND m.user_id = job.requested_by
        AND m.is_active AND u.is_active FOR SHARE OF u
  ) OR (job.project_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.projects WHERE id = job.project_id AND org_id = job.org_id AND status = 'ACTIVE'
  )) THEN
    fail_reason := 'GENERATION_ACCESS_REVOKED';
  ELSIF NOT EXISTS (
    SELECT 1 FROM public.pricing_rules WHERE id = job.pricing_rule_id AND enabled
      AND provider = (job.billing_details->>'provider') FOR SHARE
  ) THEN
    fail_reason := 'MODEL_DISABLED';
  ELSIF job.billing_details->>'provider' = 'gemini' AND (
    NULLIF(job.billing_details #>> '{estimation_policy,gemini,valid_until}', '')::timestamptz IS NULL
    OR (job.billing_details #>> '{estimation_policy,gemini,valid_until}')::timestamptz <= clock_timestamp()
  ) THEN
    fail_reason := 'MODEL_DISABLED';
  ELSE
    -- Serialize provider submission, cost review and pauses.
    PERFORM 1 FROM public.provider_controls WHERE provider = (job.billing_details->>'provider') AND enabled FOR UPDATE;
    IF NOT FOUND THEN
      fail_reason := 'PROVIDER_PAUSED';
    ELSE
      month_start := date_trunc('month', clock_timestamp() AT TIME ZONE 'UTC')::date;
      SELECT COALESCE(sum(reserved_micro_usd), 0) INTO prior_exposure
        FROM public.platform_budgets WHERE month < month_start;
      UPDATE public.platform_budgets SET reserved_micro_usd = reserved_micro_usd + attempt.estimated_cost_micro_usd
        WHERE month = month_start
          AND committed_micro_usd::numeric + reserved_micro_usd + prior_exposure
            + attempt.estimated_cost_micro_usd <= limit_micro_usd;
      IF NOT FOUND THEN fail_reason := 'PROVIDER_BUDGET_UNAVAILABLE'; END IF;
    END IF;
  END IF;

  -- Recheck the fence after all locks. Raising on expiry rolls back a tentative budget write.
  IF NOT public.mock_owns_execution(job, p_attempt, p_token) THEN
    RAISE EXCEPTION 'execution lease elapsed before submission';
  END IF;
  IF fail_reason IS NULL AND job.dispatch_deadline <= clock_timestamp() THEN
    RAISE EXCEPTION 'dispatch deadline elapsed before submission';
  END IF;
  IF fail_reason IS NOT NULL THEN
    UPDATE public.job_attempts SET finished_at = clock_timestamp(), failure_code = fail_reason
      WHERE id = p_attempt;
    PERFORM public.release_mock_job_hold(job, fail_reason);
    RETURN NULL;
  END IF;

  UPDATE public.job_attempts SET phase = 'SUBMITTING', submitted_at = clock_timestamp(),
    cost_status = 'EXPOSED', budget_month = month_start, exposure_micro_usd = attempt.estimated_cost_micro_usd
    WHERE id = p_attempt;
  RETURN CASE WHEN job.billing_details->>'provider' = 'gemini'
    THEN job.billing_details || jsonb_build_object('input', job.normalized_input)
    ELSE job.billing_details END;
END;
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION record_generation_provider_incident(p_provider text, p_reason text, p_attempt uuid) RETURNS boolean
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  UPDATE public.provider_controls SET enabled = false, paused_reason = p_reason, paused_at = clock_timestamp()
    WHERE provider = p_provider AND enabled;
  INSERT INTO public.admin_audit(action,target_type,target_id,reason,details)
    VALUES ('PROVIDER_PAUSE','provider',p_provider,p_reason,jsonb_build_object('attempt_id',p_attempt));
  RETURN true;
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION record_generation_provider_incident(text, text, uuid) FROM PUBLIC;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION record_mock_outcome(
  p_job uuid, p_attempt uuid, p_token uuid, p_outcome text, p_actual bigint,
  p_usage jsonb, p_reconcile_minutes integer
) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  job public.jobs%ROWTYPE;
  attempt public.job_attempts%ROWTYPE;
  observed_at timestamptz;
  pause_reason text;
  paused boolean := false;
BEGIN
  IF p_reconcile_minutes IS NULL OR p_reconcile_minutes NOT BETWEEN 1 AND 60
    OR p_outcome IS NULL OR p_outcome NOT IN ('confirmed','unknown','rejected','credential_error')
    OR (p_outcome = 'confirmed' AND (p_actual IS NULL OR p_actual < 0))
    OR (p_outcome <> 'confirmed' AND p_actual IS NOT NULL)
  THEN RAISE EXCEPTION 'invalid mock outcome'; END IF;

  job := public.lock_mock_execution_job(p_job);
  IF NOT public.mock_owns_execution(job, p_attempt, p_token) THEN RETURN 'stale'; END IF;
  SELECT * INTO attempt FROM public.job_attempts WHERE id = p_attempt AND job_id = p_job FOR UPDATE;
  IF NOT FOUND OR attempt.phase <> 'SUBMITTING' OR attempt.cost_status <> 'EXPOSED' THEN
    RETURN 'stale';
  END IF;
  -- Only bounded, structured metering evidence is stored.
  IF p_outcome = 'confirmed' THEN
    IF jsonb_typeof(p_usage) IS DISTINCT FROM 'object'
      OR jsonb_typeof(p_usage->'input_units') IS DISTINCT FROM 'string'
      OR jsonb_typeof(p_usage->'output_ms') IS DISTINCT FROM 'string'
      OR (job.billing_details->>'provider' = 'mock' AND (
        p_usage - 'input_units' - 'output_ms' <> '{}'::jsonb
        OR p_usage->>'input_units' !~ '^[1-9][0-9]{0,4}$'
        OR p_usage->>'output_ms' !~ '^[1-9][0-9]{0,6}$'
      ))
      OR (job.billing_details->>'provider' = 'gemini' AND (
        p_usage - 'input_units' - 'output_ms' - 'output_tokens' <> '{}'::jsonb
        OR jsonb_typeof(p_usage->'output_tokens') IS DISTINCT FROM 'string'
        OR p_usage->>'input_units' !~ '^(0|[1-9][0-9]{0,4})$'
        OR p_usage->>'output_tokens' !~ '^(0|[1-9][0-9]{0,4})$'
        OR p_usage->>'output_ms' !~ '^(0|[1-9][0-9]{0,6})$'
      ))
    THEN RAISE EXCEPTION 'invalid confirmed mock usage'; END IF;
    IF (p_usage->>'input_units')::integer > 16384
      OR (p_usage->>'output_ms')::integer > 3600000
    THEN RAISE EXCEPTION 'mock usage exceeds supported limits'; END IF;

    IF job.billing_details->>'provider' = 'gemini' AND (
      (p_usage->>'input_units')::integer > 8192 OR (p_usage->>'output_tokens')::integer > 16384
      OR (p_usage->>'output_ms')::integer > 120000
      OR p_actual IS DISTINCT FROM ceil(
        ((p_usage->>'input_units')::numeric *
          (job.billing_details #>> '{estimation_policy,gemini,input_micro_usd_per_million}')::numeric
        + (p_usage->>'output_tokens')::numeric *
          (job.billing_details #>> '{estimation_policy,gemini,output_micro_usd_per_million}')::numeric)
        / 1000000
      )::bigint
    ) THEN RAISE EXCEPTION 'invalid Gemini expense evidence'; END IF;
  ELSIF p_usage IS NOT NULL THEN
    RAISE EXCEPTION 'unexpected mock usage';
  END IF;

  IF p_outcome <> 'unknown' THEN
    PERFORM 1 FROM public.provider_controls WHERE provider = (job.billing_details->>'provider') FOR UPDATE;
    UPDATE public.platform_budgets SET reserved_micro_usd = reserved_micro_usd - attempt.exposure_micro_usd,
      committed_micro_usd = committed_micro_usd + COALESCE(p_actual, 0)
      WHERE month = attempt.budget_month AND reserved_micro_usd >= attempt.exposure_micro_usd;
    IF NOT FOUND THEN RAISE EXCEPTION 'invalid provider exposure'; END IF;
    IF p_outcome = 'credential_error' THEN pause_reason := 'PROVIDER_CREDENTIAL_ERROR'; END IF;
    IF p_actual > attempt.exposure_micro_usd THEN pause_reason := 'PROVIDER_COST_OVERAGE'; END IF;
    IF pause_reason IS NOT NULL THEN paused := public.record_generation_provider_incident(job.billing_details->>'provider', pause_reason, p_attempt); END IF;
  END IF;

  IF NOT public.mock_owns_execution(job, p_attempt, p_token) THEN
    RAISE EXCEPTION 'execution lease elapsed before recording outcome';
  END IF;
  observed_at := clock_timestamp();

  IF p_outcome IN ('rejected','credential_error') THEN
    UPDATE public.job_attempts SET phase = 'REJECTED', cost_status = 'NOT_BILLABLE',
      actual_cost_micro_usd = 0, exposure_micro_usd = 0, finished_at = observed_at,
      failure_code = COALESCE(pause_reason, 'PROVIDER_REJECTED')
      WHERE id = p_attempt;
    PERFORM public.release_mock_job_hold(job, COALESCE(pause_reason, 'PROVIDER_REJECTED'));
  ELSE
    UPDATE public.job_attempts SET
      phase = CASE p_outcome WHEN 'confirmed' THEN 'SUCCEEDED' ELSE 'UNKNOWN' END,
      cost_status = CASE p_outcome WHEN 'confirmed' THEN 'CONFIRMED' ELSE 'UNKNOWN' END,
      exposure_micro_usd = CASE p_outcome WHEN 'confirmed' THEN 0 ELSE attempt.exposure_micro_usd END,
      actual_cost_micro_usd = p_actual,
      usage = p_usage,
      finished_at = CASE p_outcome WHEN 'confirmed' THEN observed_at END,
      failure_code = CASE p_outcome WHEN 'unknown' THEN 'PROVIDER_OUTCOME_UNKNOWN' END
      WHERE id = p_attempt;
    UPDATE public.jobs SET status = 'RECONCILING', execution_token = NULL, lease_expires_at = NULL,
      resolution_deadline = observed_at + make_interval(mins => p_reconcile_minutes)
      WHERE id = p_job;
  END IF;
  RETURN CASE WHEN paused THEN 'provider_paused' ELSE 'recorded' END;
END;
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION recover_mock_execution(p_job uuid, p_reconcile_minutes integer)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  job public.jobs%ROWTYPE;
  attempt public.job_attempts%ROWTYPE;
  provider_enabled boolean := false;
BEGIN
  IF p_reconcile_minutes IS NULL OR p_reconcile_minutes NOT BETWEEN 1 AND 60 THEN
    RAISE EXCEPTION 'invalid reconciliation duration';
  END IF;
  job := public.lock_mock_execution_job(p_job);
  IF job.id IS NULL OR job.status NOT IN ('PROCESSING','RECONCILING')
    OR job.lease_expires_at > clock_timestamp()
  THEN RETURN 'skipped'; END IF;

  SELECT * INTO attempt FROM public.job_attempts WHERE id = job.current_attempt_id AND job_id = p_job FOR UPDATE;
  IF NOT FOUND THEN RETURN 'skipped'; END IF;
  IF job.status = 'PROCESSING' THEN
    IF attempt.phase = 'PREPARED' AND attempt.cost_status = 'NONE' THEN
      UPDATE public.job_attempts SET finished_at = clock_timestamp(), failure_code = 'EXECUTION_LEASE_EXPIRED'
        WHERE id = attempt.id;
      IF job.dispatch_deadline > clock_timestamp() THEN
        provider_enabled := public.lock_generation_provider(job.billing_details->>'provider');
      END IF;
      IF provider_enabled AND job.dispatch_deadline > clock_timestamp() THEN
        UPDATE public.jobs SET status = 'ACCEPTED', current_attempt_id = NULL, execution_token = NULL,
          lease_expires_at = NULL, dispatch_retry_after = NULL WHERE id = p_job;
        RETURN 'requeued';
      END IF;
      PERFORM public.release_mock_job_hold(job,
        CASE WHEN job.dispatch_deadline <= clock_timestamp() THEN 'DISPATCH_DEADLINE_EXCEEDED'
          ELSE 'PROVIDER_PAUSED' END);
      RETURN 'refunded';
    END IF;

    IF attempt.phase <> 'SUBMITTING' OR attempt.cost_status <> 'EXPOSED' THEN
      RETURN 'skipped';
    END IF;
    job.resolution_deadline := job.lease_expires_at + make_interval(mins => p_reconcile_minutes);
    UPDATE public.job_attempts SET phase = 'UNKNOWN', cost_status = 'UNKNOWN',
      failure_code = 'PROVIDER_OUTCOME_UNKNOWN' WHERE id = attempt.id;
    UPDATE public.jobs SET status = 'RECONCILING', execution_token = NULL, lease_expires_at = NULL,
      resolution_deadline = job.resolution_deadline WHERE id = p_job;
    IF job.resolution_deadline > clock_timestamp() THEN RETURN 'reconciling'; END IF;
  ELSIF job.resolution_deadline > clock_timestamp() THEN
    RETURN 'skipped';
  END IF;

  PERFORM public.release_mock_job_hold(job, 'RECONCILIATION_DEADLINE_EXCEEDED');
  RETURN 'refunded';
END;
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION claim_mock_output(p_job uuid, p_attempt uuid, p_lease_seconds integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  job public.jobs%ROWTYPE;
  attempt public.job_attempts%ROWTYPE;
  token uuid;
BEGIN
  IF p_lease_seconds IS NULL OR p_lease_seconds NOT BETWEEN 151 AND 900 THEN
    RAISE EXCEPTION 'invalid output lease';
  END IF;
  job := public.lock_mock_execution_job(p_job);
  IF job.id IS NULL OR job.status <> 'RECONCILING'
    OR job.resolution_deadline <= clock_timestamp()
    OR job.lease_expires_at > clock_timestamp()
    OR (p_attempt IS NOT NULL AND job.current_attempt_id IS DISTINCT FROM p_attempt)
  THEN RETURN NULL; END IF;

  SELECT * INTO attempt FROM public.job_attempts
    WHERE id = job.current_attempt_id AND job_id = p_job AND phase = 'SUCCEEDED'
      AND cost_status = 'CONFIRMED' AND actual_cost_micro_usd IS NOT NULL
      AND (usage->>'output_ms')::integer > 0 FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;

  token := gen_random_uuid();
  UPDATE public.jobs SET execution_token = token,
    lease_expires_at = least(resolution_deadline, clock_timestamp() + make_interval(secs => p_lease_seconds))
    WHERE id = p_job AND resolution_deadline > clock_timestamp();
  IF NOT FOUND THEN RETURN NULL; END IF;

  RETURN jsonb_build_object(
    'token', token, 'job_id', p_job, 'org_id', job.org_id, 'attempt_id', attempt.id,
    'pricing_rule_id', job.pricing_rule_id, 'pricing_version', job.pricing_version,
    'model', job.billing_details->>'model', 'usage', attempt.usage,
    'provider_micro_usd', attempt.actual_cost_micro_usd::text)
    || CASE WHEN job.billing_details->>'provider' = 'gemini'
      THEN jsonb_build_object('provider', 'gemini') ELSE '{}'::jsonb END;
END;
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION settle_mock_output(
  p_job uuid, p_attempt uuid, p_token uuid, p_bytes bigint, p_checksum text, p_duration integer
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  job public.jobs%ROWTYPE;
  attempt public.job_attempts%ROWTYPE;
  priced_credits numeric;
  charge bigint;
  released bigint;
  prefix text;
BEGIN
  IF p_duration IS NULL OR p_duration NOT BETWEEN 1 AND 120000 OR p_bytes IS NULL
    OR p_bytes NOT BETWEEN 46 AND 6022144 OR p_checksum IS NULL OR p_checksum !~ '^[a-f0-9]{64}$'
  THEN RAISE EXCEPTION 'invalid verified WAV evidence'; END IF;

  job := public.lock_mock_execution_job(p_job);
  IF job.id IS NULL OR job.status <> 'RECONCILING'
    OR p_attempt IS NULL OR p_token IS NULL
    OR job.current_attempt_id IS DISTINCT FROM p_attempt OR job.execution_token IS DISTINCT FROM p_token
    OR job.lease_expires_at IS NULL OR job.lease_expires_at <= clock_timestamp()
    OR job.resolution_deadline <= clock_timestamp()
    OR (job.project_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public.projects WHERE id = job.project_id AND org_id = job.org_id
        AND status IN ('ACTIVE','ARCHIVED')
    ))
  THEN RETURN false; END IF;

  IF (job.billing_details->>'provider' = 'mock' AND p_bytes <> 44 + p_duration::bigint * 16)
    OR (job.billing_details->>'provider' = 'gemini' AND p_bytes < 44 + (p_duration - 1)::bigint * 48)
  THEN RAISE EXCEPTION 'invalid verified provider WAV evidence'; END IF;

  SELECT * INTO attempt FROM public.job_attempts
    WHERE id = p_attempt AND job_id = p_job AND phase = 'SUCCEEDED' AND cost_status = 'CONFIRMED'
      AND actual_cost_micro_usd IS NOT NULL FOR UPDATE;
  IF NOT FOUND OR (attempt.usage->>'output_ms')::integer IS DISTINCT FROM p_duration THEN
    RETURN false;
  END IF;

  priced_credits := ceil((attempt.usage->>'input_units')::numeric
      * (job.billing_details #>> '{estimation_policy,input_credits_per_thousand}')::numeric / 1000)
    + ceil(p_duration::numeric * (job.billing_details->>'credits_per_unit')::numeric / 60000)
    + (job.billing_details #>> '{estimation_policy,fixed_fee_credits}')::numeric;
  IF priced_credits IS NULL OR priced_credits <= 0 THEN RAISE EXCEPTION 'invalid snapshot settlement price'; END IF;
  charge := least(job.reserved_credits::numeric, priced_credits)::bigint;
  released := job.reserved_credits - charge;
  prefix := 'org/' || job.org_id || '/jobs/' || p_job || '/attempts/' || p_attempt || '/';

  UPDATE public.credit_accounts SET available = available + released, reserved = reserved - job.reserved_credits
    WHERE org_id = job.org_id AND reserved >= job.reserved_credits
      AND available <= 9223372036854775807 - released;
  IF NOT FOUND THEN RAISE EXCEPTION 'invalid settlement wallet'; END IF;

  UPDATE public.credit_reservations SET status = 'SETTLED', settled_amount = charge
    WHERE job_id = p_job AND org_id = job.org_id AND status = 'RESERVED'
      AND authorized_amount = job.reserved_credits;
  IF NOT FOUND THEN RAISE EXCEPTION 'invalid settlement reservation'; END IF;

  INSERT INTO public.credit_ledger
    (org_id, job_id, kind, available_delta, reserved_delta, operation_key, actor_type, reason_code)
    VALUES (job.org_id, p_job, 'SETTLE', released, -job.reserved_credits,
      'settle:' || p_job::text, 'SYSTEM', 'VERIFIED_WAV');

  INSERT INTO public.assets
    (org_id, job_id, attempt_id, project_id, media_type, s3_key, title, mime_type, bytes, checksum_sha256, details)
    VALUES (job.org_id, p_job, p_attempt, job.project_id, 'audio', prefix || 'original.wav',
      'Generated speech', 'audio/wav', p_bytes, p_checksum,
      jsonb_build_object('duration_ms', p_duration, 'sample_rate_hz', CASE job.billing_details->>'provider' WHEN 'gemini' THEN 24000 ELSE 8000 END, 'channels', 1, 'bits_per_sample', 16));

  UPDATE public.job_attempts SET result_s3_key = prefix || 'original.wav',
    manifest_s3_key = prefix || 'manifest.json' WHERE id = p_attempt;
  UPDATE public.jobs SET status = 'COMPLETED', charged_credits = charge, finished_at = clock_timestamp(),
    lease_expires_at = NULL, execution_token = NULL, dispatch_retry_after = NULL
    WHERE id = p_job AND lease_expires_at > clock_timestamp() AND resolution_deadline > clock_timestamp();
  IF NOT FOUND THEN RAISE EXCEPTION 'output lease elapsed before settlement'; END IF;
  RETURN true;
END;
$$;
