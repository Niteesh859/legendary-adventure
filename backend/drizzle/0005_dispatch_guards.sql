-- Shared lock order: organization, optional project, job, provider or wallet.
-- An unacknowledged send retains its cooldown so an overlapping scan cannot resend it immediately.
CREATE FUNCTION claim_mock_dispatch(p_org uuid, p_job uuid, p_cooldown integer)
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
      AND billing_details->>'provider' = 'mock' AND billing_details->>'schema_version' = '1'
      AND EXISTS (SELECT 1 FROM public.credit_reservations c WHERE c.job_id = p_job
        AND c.org_id = p_org AND c.status = 'RESERVED')
    FOR UPDATE;
  IF NOT FOUND OR NOT public.lock_mock_provider() THEN RETURN NULL; END IF;

  UPDATE public.jobs SET dispatch_retry_after = clock_timestamp() + make_interval(secs => p_cooldown)
    WHERE id = p_job AND org_id = p_org AND dispatch_deadline > clock_timestamp()
    RETURNING dispatch_retry_after INTO ticket;
  RETURN ticket;
END;
$$;
--> statement-breakpoint
CREATE FUNCTION record_mock_dispatch(p_org uuid, p_job uuid, p_ticket timestamptz, p_cooldown integer)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF p_cooldown IS NULL OR p_cooldown NOT BETWEEN 5 AND 900 THEN
    RAISE EXCEPTION 'invalid dispatch cooldown';
  END IF;
  PERFORM 1 FROM public.organizations WHERE id = p_org FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  UPDATE public.jobs
    SET last_dispatch_at = statement_timestamp(),
        dispatch_retry_after = statement_timestamp() + make_interval(secs => p_cooldown)
    WHERE id = p_job AND org_id = p_org AND status = 'ACCEPTED'
      AND dispatch_retry_after = p_ticket AND p_ticket > clock_timestamp();
  RETURN FOUND;
END;
$$;
--> statement-breakpoint
CREATE FUNCTION expire_mock_admission(p_org uuid, p_job uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  held bigint;
BEGIN
  PERFORM 1 FROM public.organizations WHERE id = p_org FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;

  SELECT reserved_credits INTO held FROM public.jobs
    WHERE id = p_job AND org_id = p_org AND status = 'ACCEPTED'
      AND current_attempt_id IS NULL AND execution_token IS NULL
      AND dispatch_deadline <= clock_timestamp()
      AND billing_details->>'provider' = 'mock' AND billing_details->>'schema_version' = '1'
    FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;

  UPDATE public.credit_accounts
    SET available = available + held, reserved = reserved - held
    WHERE org_id = p_org AND reserved >= held AND available <= 9223372036854775807 - held;
  IF NOT FOUND THEN RAISE EXCEPTION 'invalid admission wallet'; END IF;

  UPDATE public.credit_reservations SET status = 'RELEASED'
    WHERE job_id = p_job AND org_id = p_org AND status = 'RESERVED' AND authorized_amount = held;
  IF NOT FOUND THEN RAISE EXCEPTION 'invalid admission reservation'; END IF;

  INSERT INTO public.credit_ledger
    (org_id, job_id, kind, available_delta, reserved_delta, operation_key, actor_type, reason_code)
    VALUES (p_org, p_job, 'RELEASE', held, -held, 'release:' || p_job::text,
            'SYSTEM', 'DISPATCH_DEADLINE_EXCEEDED');

  UPDATE public.jobs SET status = 'FAILED', finished_at = clock_timestamp(),
      dispatch_retry_after = NULL, safe_error_code = 'GENERATION_FAILED',
      internal_error_code = 'DISPATCH_DEADLINE_EXCEEDED'
    WHERE id = p_job AND org_id = p_org;
  RETURN true;
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION claim_mock_dispatch(uuid, uuid, integer),
  record_mock_dispatch(uuid, uuid, timestamptz, integer),
  expire_mock_admission(uuid, uuid) FROM PUBLIC;
