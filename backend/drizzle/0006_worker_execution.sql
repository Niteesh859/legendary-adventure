-- Worker transitions lock organization, optional project, job, attempt, provider,
-- budget and wallet in that order. Only the outer functions are runtime entry points.
CREATE FUNCTION lock_mock_execution_job(p_job uuid) RETURNS public.jobs
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  job public.jobs%ROWTYPE;
BEGIN
  SELECT org_id, project_id INTO job.org_id, job.project_id FROM public.jobs
    WHERE id = p_job AND billing_details->>'provider' = 'mock'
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
CREATE FUNCTION release_mock_job_hold(p_job public.jobs, p_reason text) RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  UPDATE public.credit_accounts
    SET available = available + p_job.reserved_credits, reserved = reserved - p_job.reserved_credits
    WHERE org_id = p_job.org_id AND reserved >= p_job.reserved_credits
      AND available <= 9223372036854775807 - p_job.reserved_credits;
  IF NOT FOUND THEN RAISE EXCEPTION 'invalid job wallet'; END IF;

  UPDATE public.credit_reservations SET status = 'RELEASED'
    WHERE job_id = p_job.id AND org_id = p_job.org_id AND status = 'RESERVED'
      AND authorized_amount = p_job.reserved_credits;
  IF NOT FOUND THEN RAISE EXCEPTION 'invalid job reservation'; END IF;

  INSERT INTO public.credit_ledger
    (org_id, job_id, kind, available_delta, reserved_delta, operation_key, actor_type, reason_code)
    VALUES (p_job.org_id, p_job.id, 'RELEASE', p_job.reserved_credits, -p_job.reserved_credits,
      'release:' || p_job.id::text, 'SYSTEM', p_reason);

  UPDATE public.jobs SET status = 'FAILED', finished_at = clock_timestamp(),
      dispatch_retry_after = NULL, execution_token = NULL, lease_expires_at = NULL,
      safe_error_code = 'GENERATION_FAILED', internal_error_code = p_reason
    WHERE id = p_job.id;
END;
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION expire_mock_admission(p_org uuid, p_job uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  job public.jobs%ROWTYPE;
BEGIN
  job := public.lock_mock_execution_job(p_job);
  IF job.id IS NULL OR job.org_id IS DISTINCT FROM p_org OR job.status <> 'ACCEPTED'
    OR job.current_attempt_id IS NOT NULL OR job.execution_token IS NOT NULL
    OR job.dispatch_deadline > clock_timestamp()
  THEN RETURN false; END IF;

  PERFORM public.release_mock_job_hold(job, 'DISPATCH_DEADLINE_EXCEEDED');
  RETURN true;
END;
$$;
--> statement-breakpoint
CREATE FUNCTION claim_mock_execution(p_job uuid, p_lease_seconds integer)
RETURNS TABLE(attempt_id uuid, token uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  job public.jobs%ROWTYPE;
BEGIN
  IF p_lease_seconds IS NULL OR p_lease_seconds NOT BETWEEN 151 AND 900 THEN
    RAISE EXCEPTION 'invalid execution lease';
  END IF;
  job := public.lock_mock_execution_job(p_job);
  IF job.id IS NULL OR job.status <> 'ACCEPTED' OR job.dispatch_deadline <= clock_timestamp()
    OR job.current_attempt_id IS NOT NULL OR job.execution_token IS NOT NULL
    OR NOT EXISTS (SELECT 1 FROM public.credit_reservations
      WHERE job_id = p_job AND org_id = job.org_id AND status = 'RESERVED'
        AND authorized_amount = job.reserved_credits)
  THEN RETURN; END IF;

  INSERT INTO public.job_attempts(job_id, estimated_cost_micro_usd)
    VALUES (p_job, (job.billing_details->>'estimated_provider_micro_usd')::bigint)
    RETURNING id INTO attempt_id;
  token := gen_random_uuid();
  UPDATE public.jobs SET status = 'PROCESSING', current_attempt_id = attempt_id,
    execution_token = token, lease_expires_at = clock_timestamp() + make_interval(secs => p_lease_seconds)
    WHERE id = p_job;
  RETURN NEXT;
END;
$$;
--> statement-breakpoint
CREATE FUNCTION mock_owns_execution(p_job public.jobs, p_attempt uuid, p_token uuid)
RETURNS boolean LANGUAGE sql SET search_path = pg_catalog AS $$
  SELECT COALESCE(p_job.status = 'PROCESSING' AND p_job.current_attempt_id = p_attempt
    AND p_job.execution_token = p_token AND p_job.lease_expires_at > clock_timestamp(), false);
$$;
--> statement-breakpoint
CREATE FUNCTION begin_mock_submission(p_job uuid, p_attempt uuid, p_token uuid)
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
      AND provider = 'mock' FOR SHARE
  ) THEN
    fail_reason := 'MODEL_DISABLED';
  ELSE
    -- A single provider row serializes mock submissions, cost reviews and pauses.
    PERFORM 1 FROM public.provider_controls WHERE provider = 'mock' AND enabled FOR UPDATE;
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
  RETURN job.billing_details;
END;
$$;
--> statement-breakpoint
CREATE FUNCTION pause_mock_submission(p_reason text) RETURNS boolean
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  UPDATE public.provider_controls SET enabled = false, paused_reason = p_reason, paused_at = clock_timestamp()
    WHERE provider = 'mock' AND enabled;
  IF NOT FOUND THEN RETURN false; END IF;
  INSERT INTO public.admin_audit(action,target_type,target_id,reason)
    VALUES ('PROVIDER_PAUSE','provider','mock',p_reason);
  RETURN true;
END;
$$;
--> statement-breakpoint
CREATE FUNCTION record_mock_outcome(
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
  IF p_outcome <> 'unknown' THEN
    PERFORM 1 FROM public.provider_controls WHERE provider = 'mock' FOR UPDATE;
    UPDATE public.platform_budgets SET reserved_micro_usd = reserved_micro_usd - attempt.exposure_micro_usd,
      committed_micro_usd = committed_micro_usd + COALESCE(p_actual, 0)
      WHERE month = attempt.budget_month AND reserved_micro_usd >= attempt.exposure_micro_usd;
    IF NOT FOUND THEN RAISE EXCEPTION 'invalid provider exposure'; END IF;
    IF p_outcome = 'credential_error' THEN pause_reason := 'PROVIDER_CREDENTIAL_ERROR'; END IF;
    IF p_actual > attempt.exposure_micro_usd THEN pause_reason := 'PROVIDER_COST_OVERAGE'; END IF;
    IF pause_reason IS NOT NULL THEN paused := public.pause_mock_submission(pause_reason); END IF;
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
CREATE FUNCTION recover_mock_execution(p_job uuid, p_reconcile_minutes integer)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  job public.jobs%ROWTYPE;
  attempt public.job_attempts%ROWTYPE;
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
      IF job.dispatch_deadline > clock_timestamp() AND public.lock_mock_provider() THEN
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
REVOKE ALL ON FUNCTION lock_mock_execution_job(uuid), release_mock_job_hold(public.jobs, text),
  mock_owns_execution(public.jobs, uuid, uuid), pause_mock_submission(text),
  claim_mock_execution(uuid, integer), begin_mock_submission(uuid, uuid, uuid),
  record_mock_outcome(uuid, uuid, uuid, text, bigint, jsonb, integer),
  recover_mock_execution(uuid, integer) FROM PUBLIC;
