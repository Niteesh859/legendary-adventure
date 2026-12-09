CREATE FUNCTION claim_mock_output(p_job uuid, p_attempt uuid, p_lease_seconds integer)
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
      AND cost_status = 'CONFIRMED' AND actual_cost_micro_usd IS NOT NULL FOR UPDATE;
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
    'provider_micro_usd', attempt.actual_cost_micro_usd::text);
END;
$$;
--> statement-breakpoint
CREATE FUNCTION release_mock_output_claim(p_job uuid, p_attempt uuid, p_token uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  job public.jobs%ROWTYPE;
BEGIN
  job := public.lock_mock_execution_job(p_job);
  IF job.status = 'RECONCILING' AND job.current_attempt_id = p_attempt AND job.execution_token = p_token
  THEN
    UPDATE public.jobs SET execution_token = NULL, lease_expires_at = NULL WHERE id = p_job;
  END IF;
END;
$$;
--> statement-breakpoint
CREATE FUNCTION settle_mock_output(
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
    OR p_bytes <> 44 + p_duration::bigint * 16 OR p_checksum IS NULL OR p_checksum !~ '^[a-f0-9]{64}$'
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
      jsonb_build_object('duration_ms', p_duration, 'sample_rate_hz', 8000, 'channels', 1, 'bits_per_sample', 16));

  UPDATE public.job_attempts SET result_s3_key = prefix || 'original.wav',
    manifest_s3_key = prefix || 'manifest.json' WHERE id = p_attempt;
  UPDATE public.jobs SET status = 'COMPLETED', charged_credits = charge, finished_at = clock_timestamp(),
    lease_expires_at = NULL, execution_token = NULL, dispatch_retry_after = NULL
    WHERE id = p_job AND lease_expires_at > clock_timestamp() AND resolution_deadline > clock_timestamp();
  IF NOT FOUND THEN RAISE EXCEPTION 'output lease elapsed before settlement'; END IF;
  RETURN true;
END;
$$;
--> statement-breakpoint
CREATE FUNCTION resolve_mock_dead_letter(p_job uuid)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  job public.jobs%ROWTYPE;
  attempt public.job_attempts%ROWTYPE;
  disposition text;
BEGIN
  IF p_job IS NULL THEN
    disposition := 'MALFORMED';
  ELSE
    job := public.lock_mock_execution_job(p_job);
    IF job.id IS NULL THEN
      disposition := CASE WHEN EXISTS (SELECT 1 FROM public.jobs WHERE id = p_job)
        THEN 'HISTORICAL' ELSE 'MISSING' END;
    ELSIF job.status IN ('COMPLETED','FAILED') THEN
      disposition := 'TERMINAL';
    ELSIF job.status IN ('PROCESSING','RECONCILING') AND job.lease_expires_at > clock_timestamp() THEN
      disposition := 'ACTIVE_LEASE';
    ELSE
      IF job.current_attempt_id IS NOT NULL THEN
        SELECT * INTO STRICT attempt FROM public.job_attempts
          WHERE job_id = p_job AND id = job.current_attempt_id FOR UPDATE;
        IF attempt.phase = 'SUBMITTING' AND attempt.cost_status = 'EXPOSED' THEN
          UPDATE public.job_attempts SET phase = 'UNKNOWN', cost_status = 'UNKNOWN',
            failure_code = 'PROVIDER_OUTCOME_UNKNOWN' WHERE id = attempt.id;
        ELSIF attempt.phase = 'PREPARED' THEN
          UPDATE public.job_attempts SET failure_code = 'DLQ_EXHAUSTED', finished_at = clock_timestamp()
            WHERE id = attempt.id;
        END IF;
      END IF;
      PERFORM public.release_mock_job_hold(job, 'DLQ_EXHAUSTED');
      disposition := 'REFUNDED';
    END IF;
  END IF;
  INSERT INTO public.admin_audit(action,target_type,target_id,reason)
    VALUES ('JOB_DEAD_LETTER','job',p_job::text,disposition);
  RETURN disposition;
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION claim_mock_output(uuid, uuid, integer), release_mock_output_claim(uuid, uuid, uuid),
  settle_mock_output(uuid, uuid, uuid, bigint, text, integer), resolve_mock_dead_letter(uuid) FROM PUBLIC;
