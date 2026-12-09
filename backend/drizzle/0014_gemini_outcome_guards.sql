-- Make the shared budget lock provider-independent and handle transient Gemini 429s.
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
      -- Serialize authorizations across providers before choosing the UTC budget month.
      PERFORM pg_advisory_xact_lock(hashtextextended('film-assets:platform-budget-submission', 0));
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
    OR p_outcome IS NULL OR p_outcome NOT IN ('confirmed','unknown','rejected','credential_error','throttled')
    OR (p_outcome = 'confirmed' AND (p_actual IS NULL OR p_actual < 0))
    OR (p_outcome <> 'confirmed' AND p_actual IS NOT NULL)
  THEN RAISE EXCEPTION 'invalid mock outcome'; END IF;

  job := public.lock_mock_execution_job(p_job);
  IF NOT public.mock_owns_execution(job, p_attempt, p_token) THEN RETURN 'stale'; END IF;
  IF p_outcome = 'throttled' AND job.billing_details->>'provider' <> 'gemini'
  THEN RAISE EXCEPTION 'throttled disposition requires Gemini'; END IF;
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

  IF p_outcome NOT IN ('unknown','throttled') THEN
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
  ELSIF p_outcome = 'throttled' THEN
    UPDATE public.job_attempts SET phase = 'UNKNOWN', cost_status = 'UNKNOWN',
      failure_code = 'PROVIDER_THROTTLED', finished_at = observed_at WHERE id = p_attempt;
    PERFORM public.release_mock_job_hold(job, 'PROVIDER_THROTTLED');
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
  RETURN CASE
    WHEN paused THEN 'provider_paused'
    WHEN p_outcome = 'throttled' THEN 'provider_throttled'
    ELSE 'recorded'
  END;
END;
$$;
