-- Keep the first pause reason and audit each observed in-flight incident.
-- The caller's execution fence and outcome transition deduplicate by attempt.
CREATE FUNCTION record_mock_provider_incident(p_reason text, p_attempt uuid) RETURNS boolean
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  UPDATE public.provider_controls SET enabled = false, paused_reason = p_reason, paused_at = clock_timestamp()
    WHERE provider = 'mock' AND enabled;
  INSERT INTO public.admin_audit(action,target_type,target_id,reason,details)
    VALUES ('PROVIDER_PAUSE','provider','mock',p_reason,jsonb_build_object('attempt_id',p_attempt));
  RETURN true;
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION record_mock_provider_incident(text, uuid) FROM PUBLIC;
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
  -- Confirmed mock cost needs bounded evidence. Other outcomes carry no usage.
  IF p_outcome = 'confirmed' THEN
    IF jsonb_typeof(p_usage) IS DISTINCT FROM 'object'
      OR jsonb_typeof(p_usage->'input_units') IS DISTINCT FROM 'string'
      OR jsonb_typeof(p_usage->'output_ms') IS DISTINCT FROM 'string'
      OR p_usage - 'input_units' - 'output_ms' <> '{}'::jsonb
      OR p_usage->>'input_units' !~ '^[1-9][0-9]{0,4}$'
      OR p_usage->>'output_ms' !~ '^[1-9][0-9]{0,6}$'
    THEN RAISE EXCEPTION 'invalid confirmed mock usage'; END IF;
    IF (p_usage->>'input_units')::integer > 16384
      OR (p_usage->>'output_ms')::integer > 3600000
    THEN RAISE EXCEPTION 'mock usage exceeds supported limits'; END IF;
  ELSIF p_usage IS NOT NULL THEN
    RAISE EXCEPTION 'unexpected mock usage';
  END IF;

  IF p_outcome <> 'unknown' THEN
    PERFORM 1 FROM public.provider_controls WHERE provider = 'mock' FOR UPDATE;
    UPDATE public.platform_budgets SET reserved_micro_usd = reserved_micro_usd - attempt.exposure_micro_usd,
      committed_micro_usd = committed_micro_usd + COALESCE(p_actual, 0)
      WHERE month = attempt.budget_month AND reserved_micro_usd >= attempt.exposure_micro_usd;
    IF NOT FOUND THEN RAISE EXCEPTION 'invalid provider exposure'; END IF;
    IF p_outcome = 'credential_error' THEN pause_reason := 'PROVIDER_CREDENTIAL_ERROR'; END IF;
    IF p_actual > attempt.exposure_micro_usd THEN pause_reason := 'PROVIDER_COST_OVERAGE'; END IF;
    IF pause_reason IS NOT NULL THEN paused := public.record_mock_provider_incident(pause_reason, p_attempt); END IF;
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
        provider_enabled := public.lock_mock_provider();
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
DROP FUNCTION public.pause_mock_submission(text);
