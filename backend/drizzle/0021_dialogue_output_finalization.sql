-- Milestone 3B: fenced checkpoint recovery, final WAV settlement and a bounded
-- finalization window for v2 dialogue jobs. A METERED call whose Worker lost its
-- lease is recovered from its stored segment under a fresh token. If storage
-- confirms the segment or a READY checkpoint is missing, the job fails and the
-- customer hold is released at once; provider costs are kept. A call is never
-- submitted twice.
CREATE FUNCTION claim_dialogue_output(p_job uuid, p_lease_seconds integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  job public.jobs%ROWTYPE;
  attempt public.job_attempts%ROWTYPE;
  call public.dialogue_calls%ROWTYPE;
  ready_frames bigint;
  token uuid;
  claim jsonb;
BEGIN
  IF p_lease_seconds IS NULL OR p_lease_seconds NOT BETWEEN 151 AND 900 THEN
    RAISE EXCEPTION 'invalid dialogue output lease';
  END IF;
  job := public.lock_dialogue_job(p_job);
  IF job.id IS NULL OR job.status <> 'PROCESSING' OR job.current_attempt_id IS NULL
    OR job.lease_expires_at > clock_timestamp() THEN RETURN NULL; END IF;
  SELECT * INTO STRICT attempt FROM public.job_attempts
    WHERE id=job.current_attempt_id AND job_id=p_job FOR UPDATE;
  SELECT coalesce(sum(frames),0) INTO ready_frames FROM public.dialogue_calls
    WHERE attempt_id=attempt.id AND state='READY';

  SELECT * INTO call FROM public.dialogue_calls WHERE attempt_id=attempt.id AND state<>'READY'
    ORDER BY ordinal LIMIT 1 FOR UPDATE;
  IF FOUND THEN
    -- Only a metered call with a possibly stored segment can be recovered here.
    -- Allowed after the continuation deadline: recover_dialogue_execution
    -- gives a metered call the same reconciliation window as finalization.
    IF call.state <> 'METERED' OR attempt.phase = 'SUCCEEDED'
      OR ready_frames >= 12960000 THEN RETURN NULL; END IF;
    claim := jsonb_build_object('mode','checkpoint','ordinal',call.ordinal,
      'remaining_frames',12960000 - ready_frames);
  ELSE
    IF attempt.phase <> 'SUCCEEDED' THEN RETURN NULL; END IF;
    claim := jsonb_build_object('mode','finalize','total_frames',ready_frames,
      'calls',(SELECT jsonb_agg(jsonb_build_object('ordinal',ordinal,'frames',frames,'sha256',sha256) ORDER BY ordinal)
        FROM public.dialogue_calls WHERE attempt_id=attempt.id));
  END IF;

  token := gen_random_uuid();
  UPDATE public.jobs SET execution_token=token,
    lease_expires_at=clock_timestamp()+make_interval(secs => p_lease_seconds)
    WHERE id=p_job;
  RETURN claim || jsonb_build_object('token',token,'job_id',p_job,'org_id',job.org_id,
    'attempt_id',attempt.id,'pricing_rule_id',job.pricing_rule_id,'pricing_version',job.pricing_version,
    'reserved_credits',job.reserved_credits::text,'model',job.billing_details->>'model');
END;
$$;
--> statement-breakpoint
CREATE FUNCTION fail_dialogue_output(p_job uuid, p_attempt uuid, p_token uuid, p_ordinal integer)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  job public.jobs%ROWTYPE;
  attempt public.job_attempts%ROWTYPE;
  call public.dialogue_calls%ROWTYPE;
BEGIN
  job := public.lock_dialogue_job(p_job);
  IF public.mock_owns_execution(job,p_attempt,p_token) IS DISTINCT FROM TRUE THEN RETURN 'stale'; END IF;
  SELECT * INTO STRICT attempt FROM public.job_attempts WHERE id=p_attempt AND job_id=p_job FOR UPDATE;
  IF p_ordinal IS NOT NULL THEN
    SELECT * INTO call FROM public.dialogue_calls WHERE attempt_id=p_attempt AND ordinal=p_ordinal FOR UPDATE;
    IF NOT FOUND OR call.state <> 'METERED' OR EXISTS (SELECT 1 FROM public.dialogue_calls
        WHERE attempt_id=p_attempt AND ordinal<p_ordinal AND state<>'READY') THEN RETURN 'stale'; END IF;
    UPDATE public.dialogue_calls SET state='REJECTED' WHERE attempt_id=p_attempt AND ordinal=p_ordinal;
  ELSIF attempt.phase <> 'SUCCEEDED'
    OR EXISTS (SELECT 1 FROM public.dialogue_calls WHERE attempt_id=p_attempt AND state<>'READY') THEN
    RETURN 'stale';
  END IF;
  RETURN public.close_dialogue_work(job,attempt,'OUTPUT_CHECKPOINT_MISSING',NULL);
END;
$$;
--> statement-breakpoint
CREATE FUNCTION settle_dialogue_output(
  p_job uuid, p_attempt uuid, p_token uuid, p_bytes bigint, p_sha256 text, p_frames integer
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  job public.jobs%ROWTYPE;
  attempt public.job_attempts%ROWTYPE;
  measured bigint;
  charge bigint;
  released bigint;
  prefix text;
BEGIN
  IF p_frames IS NULL OR p_frames NOT BETWEEN 1 AND 12960000
    OR p_bytes IS DISTINCT FROM 44 + 2 * p_frames::bigint
    OR p_sha256 IS NULL OR p_sha256 !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'invalid verified dialogue WAV evidence';
  END IF;
  job := public.lock_dialogue_job(p_job);
  IF public.mock_owns_execution(job,p_attempt,p_token) IS DISTINCT FROM TRUE
    OR (job.project_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public.projects WHERE id=job.project_id AND org_id=job.org_id
        AND status IN ('ACTIVE','ARCHIVED'))) THEN RETURN false; END IF;
  SELECT * INTO STRICT attempt FROM public.job_attempts WHERE id=p_attempt AND job_id=p_job FOR UPDATE;
  IF attempt.phase <> 'SUCCEEDED' OR EXISTS (SELECT 1 FROM public.dialogue_calls
      WHERE attempt_id=p_attempt AND state<>'READY') THEN RETURN false; END IF;
  SELECT sum(frames) INTO measured FROM public.dialogue_calls WHERE attempt_id=p_attempt;
  IF measured IS DISTINCT FROM p_frames::bigint THEN
    RAISE EXCEPTION 'final WAV frames differ from checkpoints';
  END IF;

  -- One rounding for the whole job: credits per minute over 1,440,000 frames per minute.
  charge := least(job.reserved_credits::numeric,
    ceil(p_frames::numeric * (job.billing_details->>'credits_per_unit')::numeric / 1440000))::bigint;
  IF charge IS NULL OR charge < 1 THEN RAISE EXCEPTION 'invalid dialogue settlement price'; END IF;
  released := job.reserved_credits - charge;
  prefix := 'org/' || job.org_id || '/jobs/' || p_job || '/attempts/' || p_attempt || '/';

  UPDATE public.credit_accounts SET available=available+released, reserved=reserved-job.reserved_credits
    WHERE org_id=job.org_id AND reserved>=job.reserved_credits
      AND available <= 9223372036854775807 - released;
  IF NOT FOUND THEN RAISE EXCEPTION 'invalid settlement wallet'; END IF;
  UPDATE public.credit_reservations SET status='SETTLED', settled_amount=charge
    WHERE job_id=p_job AND org_id=job.org_id AND status='RESERVED'
      AND authorized_amount=job.reserved_credits;
  IF NOT FOUND THEN RAISE EXCEPTION 'invalid settlement reservation'; END IF;
  INSERT INTO public.credit_ledger
    (org_id, job_id, kind, available_delta, reserved_delta, operation_key, actor_type, reason_code)
    VALUES (job.org_id, p_job, 'SETTLE', released, -job.reserved_credits,
      'settle:' || p_job::text, 'SYSTEM', 'VERIFIED_WAV');
  INSERT INTO public.assets
    (org_id, job_id, attempt_id, project_id, media_type, s3_key, title, mime_type, bytes, checksum_sha256, details)
    VALUES (job.org_id, p_job, p_attempt, job.project_id, 'audio', prefix || 'original.wav',
      'Generated dialogue', 'audio/wav', p_bytes, p_sha256,
      jsonb_build_object('duration_ms', ceil(p_frames::numeric / 24)::bigint, 'frames', p_frames,
        'sample_rate_hz', 24000, 'channels', 1, 'bits_per_sample', 16));
  UPDATE public.job_attempts SET result_s3_key=prefix || 'original.wav',
    manifest_s3_key=prefix || 'manifest.json' WHERE id=p_attempt;
  UPDATE public.jobs SET status='COMPLETED', charged_credits=charge, finished_at=clock_timestamp(),
    lease_expires_at=NULL, execution_token=NULL, dispatch_retry_after=NULL
    WHERE id=p_job;
  RETURN true;
END;
$$;
--> statement-breakpoint
-- Adds a bounded output window: a metered call or a fully checkpointed job
-- gets one reconciliation window, measured from the end of its last lease and
-- capped at one window after the continuation deadline, before it fails and
-- releases its hold. The runtime requires the lease to fit inside one window.
-- Everything else is unchanged from 0018.
CREATE OR REPLACE FUNCTION recover_dialogue_execution(p_job uuid, p_reconcile_minutes integer)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  job public.jobs%ROWTYPE;
  attempt public.job_attempts%ROWTYPE;
BEGIN
  IF p_reconcile_minutes IS NULL OR p_reconcile_minutes NOT BETWEEN 1 AND 60 THEN
    RAISE EXCEPTION 'invalid dialogue recovery deadline';
  END IF;
  job := public.lock_dialogue_job(p_job);
  IF job.id IS NULL OR job.status NOT IN ('ACCEPTED','PROCESSING','RECONCILING')
    OR job.lease_expires_at > clock_timestamp() THEN RETURN 'skipped'; END IF;
  IF job.status='ACCEPTED' THEN
    IF job.dispatch_deadline > clock_timestamp() THEN RETURN 'skipped'; END IF;
    PERFORM public.release_mock_job_hold(job,'DISPATCH_DEADLINE_EXCEEDED');
    RETURN 'refunded';
  END IF;
  SELECT * INTO STRICT attempt FROM public.job_attempts WHERE id=job.current_attempt_id AND job_id=p_job FOR UPDATE;
  IF job.status='RECONCILING' THEN
    IF job.resolution_deadline > clock_timestamp() THEN RETURN 'skipped'; END IF;
    PERFORM public.release_mock_job_hold(job,'RECONCILIATION_DEADLINE_EXCEEDED');
    RETURN 'refunded';
  END IF;
  UPDATE public.dialogue_calls SET state='UNKNOWN' WHERE attempt_id=attempt.id AND state='SUBMITTING';
  IF FOUND THEN
    job.resolution_deadline := job.lease_expires_at + make_interval(mins => p_reconcile_minutes);
    PERFORM public.close_dialogue_work(job,attempt,'PROVIDER_OUTCOME_UNKNOWN',p_reconcile_minutes);
    IF job.resolution_deadline <= clock_timestamp() THEN
      PERFORM public.release_mock_job_hold(job,'RECONCILIATION_DEADLINE_EXCEEDED');
      RETURN 'refunded';
    END IF;
    RETURN 'reconciling';
  END IF;
  -- Stored output (a metered call, or a fully checkpointed job) gets one
  -- reconciliation window to be checked in storage. The window starts when the
  -- last lease ends, but no later than one window after the continuation
  -- deadline, so repeated claims cannot extend it indefinitely.
  IF coalesce(CASE WHEN attempt.phase='SUCCEEDED'
      OR (SELECT state FROM public.dialogue_calls WHERE attempt_id=attempt.id AND state<>'READY'
          ORDER BY ordinal LIMIT 1)='METERED'
    THEN least(greatest(job.dialogue_continue_until, coalesce(job.lease_expires_at, job.dialogue_continue_until)),
        job.dialogue_continue_until + make_interval(mins => p_reconcile_minutes))
      + make_interval(mins => p_reconcile_minutes)
    ELSE job.dialogue_continue_until END <= clock_timestamp(), true) THEN
    RETURN public.close_dialogue_work(job,attempt,CASE WHEN attempt.phase='SUCCEEDED'
      THEN 'FINALIZATION_DEADLINE_EXCEEDED' ELSE 'DISPATCH_DEADLINE_EXCEEDED' END,NULL);
  END IF;
  RETURN 'skipped';
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION claim_dialogue_output(uuid,integer), fail_dialogue_output(uuid,uuid,uuid,integer),
  settle_dialogue_output(uuid,uuid,uuid,bigint,text,integer) FROM PUBLIC;
