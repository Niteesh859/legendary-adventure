CREATE TABLE "dialogue_calls" (
	"attempt_id" uuid NOT NULL,
	"job_id" uuid NOT NULL,
	"ordinal" integer NOT NULL,
	"state" text DEFAULT 'PLANNED' NOT NULL,
	"hold_micro_usd" bigint NOT NULL,
	"actual_micro_usd" bigint,
	"input_tokens" integer,
	"output_tokens" integer,
	"frames" integer,
	"sha256" text,
	CONSTRAINT "dialogue_calls_attempt_id_ordinal_pk" PRIMARY KEY("attempt_id","ordinal"),
	CONSTRAINT "dialogue_calls_ordinal_check" CHECK (ordinal BETWEEN 0 AND 99),
	CONSTRAINT "dialogue_calls_hold_check" CHECK (hold_micro_usd > 0),
	CONSTRAINT "dialogue_calls_actual_check" CHECK (actual_micro_usd >= 0),
	CONSTRAINT "dialogue_calls_state_check" CHECK (state IN ('PLANNED','SUBMITTING','METERED','READY','REJECTED','UNKNOWN','CANCELLED')),
	CONSTRAINT "dialogue_calls_checkpoint_check" CHECK (
      (state = 'READY' AND frames IS NOT NULL AND frames BETWEEN 1 AND 12960000 AND sha256 IS NOT NULL AND sha256 ~ '^[0-9a-f]{64}$')
      OR (state <> 'READY' AND frames IS NULL AND sha256 IS NULL)
    )
);
--> statement-breakpoint
ALTER TABLE "jobs" ADD COLUMN "dialogue_continue_until" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "dialogue_calls" ADD CONSTRAINT "dialogue_calls_attempt_id_job_id_job_attempts_id_job_id_fk" FOREIGN KEY ("attempt_id","job_id") REFERENCES "public"."job_attempts"("id","job_id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
CREATE FUNCTION lock_dialogue_job(p_job uuid) RETURNS public.jobs
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  job public.jobs%ROWTYPE;
BEGIN
  SELECT * INTO job FROM public.jobs WHERE id=p_job
    AND billing_details->>'provider'='gemini' AND billing_details->>'schema_version'='2';
  IF NOT FOUND THEN RETURN NULL; END IF;
  PERFORM 1 FROM public.organizations WHERE id=job.org_id FOR UPDATE;
  IF job.project_id IS NOT NULL THEN
    PERFORM 1 FROM public.projects WHERE org_id=job.org_id AND id=job.project_id FOR SHARE;
  END IF;
  SELECT * INTO job FROM public.jobs WHERE id=p_job FOR UPDATE;
  RETURN job;
END;
$$;
--> statement-breakpoint
CREATE FUNCTION close_dialogue_work(p_job public.jobs, p_attempt public.job_attempts, p_reason text, p_reconcile_minutes integer)
RETURNS text LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  unused bigint;
  has_unknown boolean;
  until_at timestamptz;
BEGIN
  WITH cancelled AS (
    UPDATE public.dialogue_calls SET state='CANCELLED'
      WHERE attempt_id=p_attempt.id AND state='PLANNED' RETURNING hold_micro_usd
  ) SELECT coalesce(sum(hold_micro_usd),0) INTO unused FROM cancelled;
  IF unused > 0 THEN
    UPDATE public.platform_budgets SET reserved_micro_usd=reserved_micro_usd-unused
      WHERE month=p_attempt.budget_month AND reserved_micro_usd>=unused;
    IF NOT FOUND THEN RAISE EXCEPTION 'invalid dialogue exposure'; END IF;
  END IF;

  SELECT EXISTS (SELECT 1 FROM public.dialogue_calls
    WHERE attempt_id=p_attempt.id AND state='UNKNOWN') INTO has_unknown;
  UPDATE public.job_attempts SET
    phase=CASE WHEN has_unknown THEN 'UNKNOWN' ELSE 'REJECTED' END,
    cost_status=CASE WHEN has_unknown THEN 'UNKNOWN'
      WHEN actual_cost_micro_usd IS NOT NULL THEN 'CONFIRMED' ELSE 'NOT_BILLABLE' END,
    exposure_micro_usd=exposure_micro_usd-unused, failure_code=p_reason,
    finished_at=clock_timestamp()
    WHERE id=p_attempt.id;

  IF has_unknown AND p_reconcile_minutes IS NOT NULL THEN
    until_at := coalesce(p_job.resolution_deadline, clock_timestamp()+make_interval(mins => p_reconcile_minutes));
    UPDATE public.jobs SET status='RECONCILING',resolution_deadline=until_at,
      execution_token=NULL,lease_expires_at=NULL WHERE id=p_job.id;
    RETURN 'reconciling';
  END IF;
  PERFORM public.release_mock_job_hold(p_job, p_reason);
  RETURN 'refunded';
END;
$$;
--> statement-breakpoint
CREATE FUNCTION begin_dialogue_call(p_job uuid, p_lease_seconds integer, p_ceiling bigint)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  job public.jobs%ROWTYPE;
  attempt public.job_attempts%ROWTYPE;
  call public.dialogue_calls%ROWTYPE;
  chosen_month date;
  original_exposure bigint;
  old_exposure numeric;
  token uuid;
  reason text;
BEGIN
  IF p_lease_seconds IS NULL OR p_lease_seconds NOT BETWEEN 151 AND 900
    OR p_ceiling IS NULL OR p_ceiling < 1 THEN RAISE EXCEPTION 'invalid dialogue authorization'; END IF;
  job := public.lock_dialogue_job(p_job);
  IF job.id IS NULL OR job.status NOT IN ('ACCEPTED','PROCESSING')
    OR job.lease_expires_at > clock_timestamp() THEN RETURN NULL; END IF;

  original_exposure := (job.billing_details->>'estimated_provider_micro_usd')::bigint;
  IF job.current_attempt_id IS NOT NULL THEN
    SELECT * INTO STRICT attempt FROM public.job_attempts WHERE id=job.current_attempt_id AND job_id=p_job FOR UPDATE;
    SELECT * INTO call FROM public.dialogue_calls WHERE attempt_id=attempt.id AND state<>'READY'
      ORDER BY ordinal LIMIT 1 FOR UPDATE;
    IF NOT FOUND OR call.state<>'PLANNED' THEN RETURN NULL; END IF;
  ELSIF job.status <> 'ACCEPTED' THEN RETURN NULL;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.credit_reservations WHERE job_id=p_job AND org_id=job.org_id AND status='RESERVED') THEN
    RETURN NULL;
  END IF;
  IF original_exposure IS NULL OR original_exposure < 1 OR original_exposure > p_ceiling THEN
    reason := 'PROVIDER_EXPOSURE_EXCEEDED';
  ELSIF NOT EXISTS (
    SELECT 1 FROM public.organizations o JOIN public.memberships m ON m.org_id=o.id
    JOIN public.users u ON u.id=m.user_id
    WHERE o.id=job.org_id AND o.is_active AND m.user_id=job.requested_by
      AND m.is_active AND m.role='OWNER' AND u.is_active FOR SHARE OF u
  ) OR (job.project_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.projects WHERE id=job.project_id AND org_id=job.org_id AND status='ACTIVE'
  )) THEN reason := 'GENERATION_ACCESS_REVOKED';
  ELSIF NOT public.lock_dialogue_pricing_rule(job.pricing_rule_id) THEN reason := 'MODEL_DISABLED';
  ELSIF NOT public.lock_generation_provider('gemini') THEN reason := 'PROVIDER_PAUSED';
  END IF;

  IF reason IS NULL THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('film-assets:platform-budget-submission',0));
    chosen_month := date_trunc('month', clock_timestamp() AT TIME ZONE 'UTC')::date;
    IF coalesce((job.billing_details #>> '{policy,gemini,valid_until}')::timestamptz <= clock_timestamp(), true) THEN
      reason := 'MODEL_DISABLED';
    ELSIF attempt.id IS NOT NULL AND attempt.budget_month IS DISTINCT FROM chosen_month THEN
      reason := 'PROVIDER_BUDGET_MONTH_ENDED';
    ELSIF (attempt.id IS NULL AND job.dispatch_deadline <= clock_timestamp()) OR
          (attempt.id IS NOT NULL AND coalesce(job.dialogue_continue_until <= clock_timestamp(), true)) THEN
      reason := 'DISPATCH_DEADLINE_EXCEEDED';
    ELSIF attempt.id IS NULL THEN
      SELECT coalesce(sum(reserved_micro_usd),0) INTO old_exposure
        FROM public.platform_budgets WHERE month < chosen_month;
      UPDATE public.platform_budgets SET reserved_micro_usd=reserved_micro_usd+original_exposure
        WHERE month=chosen_month
          AND committed_micro_usd::numeric + reserved_micro_usd + old_exposure + original_exposure <= limit_micro_usd;
      IF NOT FOUND THEN reason := 'PROVIDER_BUDGET_UNAVAILABLE'; END IF;
    END IF;
  END IF;

  IF reason IS NOT NULL THEN
    IF attempt.id IS NOT NULL THEN
      PERFORM public.close_dialogue_work(job,attempt,reason,NULL);
    ELSE
      PERFORM public.release_mock_job_hold(job,reason);
    END IF;
    RETURN NULL;
  END IF;

  -- Recheck after the shared budget write, which can wait on settlement.
  IF (job.billing_details #>> '{policy,gemini,valid_until}')::timestamptz <= clock_timestamp()
    OR chosen_month <> date_trunc('month', clock_timestamp() AT TIME ZONE 'UTC')::date
    OR (attempt.id IS NULL AND job.dispatch_deadline <= clock_timestamp())
    OR (attempt.id IS NOT NULL AND job.dialogue_continue_until <= clock_timestamp()) THEN
    RAISE EXCEPTION 'dialogue authorization expired before submission';
  END IF;
  IF attempt.id IS NULL THEN
    INSERT INTO public.job_attempts(job_id,phase,cost_status,budget_month,estimated_cost_micro_usd,exposure_micro_usd,submitted_at)
      VALUES (p_job,'SUBMITTING','EXPOSED',chosen_month,original_exposure,original_exposure,clock_timestamp())
      RETURNING * INTO attempt;
    INSERT INTO public.dialogue_calls(attempt_id,job_id,ordinal,hold_micro_usd)
      SELECT attempt.id,p_job,(ordinality-1)::integer,(plan->>'exposure_micro_usd')::bigint
      FROM jsonb_array_elements(job.billing_details->'calls') WITH ORDINALITY AS q(plan,ordinality);
    IF (SELECT sum(hold_micro_usd) FROM public.dialogue_calls WHERE attempt_id=attempt.id)
          IS DISTINCT FROM original_exposure::numeric THEN RAISE EXCEPTION 'invalid dialogue call plan'; END IF;
    SELECT * INTO STRICT call FROM public.dialogue_calls WHERE attempt_id=attempt.id AND ordinal=0;
  END IF;

  UPDATE public.dialogue_calls SET state='SUBMITTING' WHERE attempt_id=attempt.id AND ordinal=call.ordinal;
  token := gen_random_uuid();
  UPDATE public.jobs SET status='PROCESSING',current_attempt_id=attempt.id,
    dialogue_continue_until=coalesce(dialogue_continue_until,
      clock_timestamp()+make_interval(mins => (job.billing_details->>'continuation_minutes')::integer)),
    execution_token=token,lease_expires_at=clock_timestamp()+make_interval(secs => p_lease_seconds)
    WHERE id=p_job;
  RETURN jsonb_build_object('attempt_id',attempt.id,'token',token,'ordinal',call.ordinal,
    'input',job.normalized_input,'policy',job.billing_details->'policy',
    'call',job.billing_details->'calls'->call.ordinal);
END;
$$;
--> statement-breakpoint
CREATE FUNCTION record_dialogue_call(
  p_job uuid, p_attempt uuid, p_token uuid, p_ordinal integer, p_result text,
  p_input_tokens integer, p_output_tokens integer, p_reconcile_minutes integer
) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  job public.jobs%ROWTYPE;
  attempt public.job_attempts%ROWTYPE;
  call public.dialogue_calls%ROWTYPE;
  actual bigint;
  reason text;
BEGIN
  IF p_result IS NULL OR p_result NOT IN ('usable','unusable','non_billable','unknown','credential_error')
     OR p_reconcile_minutes IS NULL OR p_reconcile_minutes NOT BETWEEN 1 AND 60 THEN
    RAISE EXCEPTION 'invalid dialogue outcome';
  END IF;
  job := public.lock_dialogue_job(p_job);
  IF public.mock_owns_execution(job,p_attempt,p_token) IS DISTINCT FROM TRUE THEN RETURN 'stale'; END IF;
  SELECT * INTO STRICT attempt FROM public.job_attempts WHERE id=p_attempt AND job_id=p_job FOR UPDATE;
  SELECT * INTO call FROM public.dialogue_calls WHERE attempt_id=p_attempt AND ordinal=p_ordinal FOR UPDATE;
  IF NOT FOUND OR call.state<>'SUBMITTING' THEN RETURN 'stale'; END IF;

  IF p_result NOT IN ('usable','unusable') AND (p_input_tokens IS NOT NULL OR p_output_tokens IS NOT NULL) THEN
    RAISE EXCEPTION 'unexpected dialogue metering';
  END IF;
  IF p_result='unknown' THEN
    UPDATE public.dialogue_calls SET state='UNKNOWN' WHERE attempt_id=p_attempt AND ordinal=p_ordinal;
    RETURN public.close_dialogue_work(job,attempt,'PROVIDER_OUTCOME_UNKNOWN',p_reconcile_minutes);
  END IF;

  IF p_result IN ('usable','unusable') THEN
    IF p_input_tokens IS NULL OR p_input_tokens NOT BETWEEN 0 AND 100000000
      OR p_output_tokens IS NULL OR p_output_tokens NOT BETWEEN 0 AND 100000000 THEN
      RAISE EXCEPTION 'invalid dialogue metering';
    END IF;
    actual := ceil((p_input_tokens::numeric * (job.billing_details #>> '{policy,gemini,input_micro_usd_per_million}')::numeric
       + p_output_tokens::numeric * (job.billing_details #>> '{policy,gemini,output_micro_usd_per_million}')::numeric) / 1000000)::bigint;
  ELSE actual := 0;
  END IF;
  IF p_result='credential_error' THEN reason := 'PROVIDER_CREDENTIAL_ERROR'; END IF;
  IF actual > call.hold_micro_usd OR p_input_tokens > 8192 OR p_output_tokens >
      (job.billing_details->'calls'->p_ordinal->>'max_output_tokens')::integer THEN
    reason := 'PROVIDER_COST_OVERAGE';
  END IF;
  PERFORM 1 FROM public.provider_controls WHERE provider='gemini' FOR UPDATE;
  UPDATE public.platform_budgets SET reserved_micro_usd=reserved_micro_usd-call.hold_micro_usd,
    committed_micro_usd=committed_micro_usd+actual
    WHERE month=attempt.budget_month AND reserved_micro_usd>=call.hold_micro_usd;
  IF NOT FOUND THEN RAISE EXCEPTION 'invalid dialogue exposure'; END IF;
  IF public.mock_owns_execution(job,p_attempt,p_token) IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'dialogue lease elapsed'; END IF;
  UPDATE public.job_attempts SET exposure_micro_usd=exposure_micro_usd-call.hold_micro_usd,
    actual_cost_micro_usd=coalesce(actual_cost_micro_usd,0)+actual
    WHERE id=p_attempt;
  UPDATE public.dialogue_calls SET state=CASE WHEN p_result='usable' AND p_output_tokens>0 AND reason IS NULL
    THEN 'METERED' ELSE 'REJECTED' END, actual_micro_usd=actual,input_tokens=p_input_tokens,output_tokens=p_output_tokens
    WHERE attempt_id=p_attempt AND ordinal=p_ordinal;
  IF reason IS NOT NULL THEN
    PERFORM public.record_generation_provider_incident('gemini',reason,p_attempt);
  END IF;
  IF reason IS NOT NULL OR p_result <> 'usable' OR p_output_tokens=0 THEN
    RETURN public.close_dialogue_work(job,attempt,coalesce(reason,'PROVIDER_OUTPUT_UNUSABLE'),NULL);
  END IF;
  RETURN 'metered';
END;
$$;
--> statement-breakpoint
CREATE FUNCTION checkpoint_dialogue_call(
  p_job uuid, p_attempt uuid, p_token uuid, p_ordinal integer, p_frames integer, p_sha256 text
) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  job public.jobs%ROWTYPE;
  attempt public.job_attempts%ROWTYPE;
  call public.dialogue_calls%ROWTYPE;
  measured bigint;
BEGIN
  IF p_frames IS NULL OR p_frames < 1 OR p_sha256 IS NULL OR p_sha256 !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'invalid dialogue checkpoint';
  END IF;
  job := public.lock_dialogue_job(p_job);
  IF public.mock_owns_execution(job,p_attempt,p_token) IS DISTINCT FROM TRUE THEN RETURN 'stale'; END IF;
  SELECT * INTO STRICT attempt FROM public.job_attempts WHERE id=p_attempt AND job_id=p_job FOR UPDATE;
  SELECT * INTO call FROM public.dialogue_calls WHERE attempt_id=p_attempt AND ordinal=p_ordinal FOR UPDATE;
  IF NOT FOUND OR call.state<>'METERED' THEN RETURN 'stale'; END IF;
  SELECT coalesce(sum(frames),0)+p_frames INTO measured FROM public.dialogue_calls WHERE attempt_id=p_attempt AND state='READY';
  IF measured > 12960000 THEN
    UPDATE public.dialogue_calls SET state='REJECTED' WHERE attempt_id=p_attempt AND ordinal=p_ordinal;
    RETURN public.close_dialogue_work(job,attempt,'PROVIDER_OUTPUT_UNUSABLE',NULL);
  END IF;
  UPDATE public.dialogue_calls SET state='READY',frames=p_frames,sha256=p_sha256
    WHERE attempt_id=p_attempt AND ordinal=p_ordinal;
  UPDATE public.jobs SET lease_expires_at=clock_timestamp(),dispatch_retry_after=NULL WHERE id=p_job;
  IF NOT EXISTS (SELECT 1 FROM public.dialogue_calls WHERE attempt_id=p_attempt AND state<>'READY') THEN
    UPDATE public.job_attempts SET phase='SUCCEEDED',cost_status='CONFIRMED' WHERE id=p_attempt;
    RETURN 'ready_to_finalize';
  END IF;
  RETURN 'next_call';
END;
$$;
--> statement-breakpoint
CREATE FUNCTION recover_dialogue_execution(p_job uuid, p_reconcile_minutes integer)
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
  IF job.dialogue_continue_until <= clock_timestamp() AND attempt.phase<>'SUCCEEDED' THEN
    RETURN public.close_dialogue_work(job,attempt,'DISPATCH_DEADLINE_EXCEEDED',NULL);
  END IF;
  RETURN 'skipped';
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION lock_dialogue_job(uuid), close_dialogue_work(public.jobs,public.job_attempts,text,integer),
  begin_dialogue_call(uuid,integer,bigint), record_dialogue_call(uuid,uuid,uuid,integer,text,integer,integer,integer),
  checkpoint_dialogue_call(uuid,uuid,uuid,integer,integer,text), recover_dialogue_execution(uuid,integer) FROM PUBLIC;
