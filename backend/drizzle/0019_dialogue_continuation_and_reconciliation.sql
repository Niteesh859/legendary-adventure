CREATE FUNCTION claim_dialogue_wake(p_job uuid, p_cooldown integer)
RETURNS timestamptz LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  job public.jobs%ROWTYPE;
  ticket timestamptz;
BEGIN
  IF p_cooldown IS NULL OR p_cooldown NOT BETWEEN 5 AND 900 THEN
    RAISE EXCEPTION 'invalid dialogue dispatch cooldown';
  END IF;
  job := public.lock_dialogue_job(p_job);
  IF job.id IS NULL OR job.status NOT IN ('ACCEPTED','PROCESSING')
    OR job.lease_expires_at > clock_timestamp() OR job.dispatch_retry_after > clock_timestamp()
    OR (job.status='ACCEPTED' AND (job.dispatch_deadline <= clock_timestamp() OR NOT EXISTS
      (SELECT 1 FROM public.provider_controls WHERE provider='gemini' AND enabled)))
    OR EXISTS (SELECT 1 FROM public.dialogue_calls WHERE attempt_id=job.current_attempt_id AND state IN ('SUBMITTING','UNKNOWN'))
  THEN RETURN NULL; END IF;
  UPDATE public.jobs SET dispatch_retry_after=clock_timestamp()+make_interval(secs => p_cooldown)
    WHERE id=p_job RETURNING dispatch_retry_after INTO ticket;
  RETURN ticket;
END;
$$;
--> statement-breakpoint
CREATE FUNCTION record_dialogue_wake(p_job uuid, p_ticket timestamptz) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  job public.jobs%ROWTYPE;
BEGIN
  job := public.lock_dialogue_job(p_job);
  IF job.id IS NULL OR p_ticket IS NULL OR job.dispatch_retry_after IS DISTINCT FROM p_ticket
    OR job.status NOT IN ('ACCEPTED','PROCESSING') THEN RETURN false; END IF;
  UPDATE public.jobs SET last_dispatch_at=clock_timestamp() WHERE id=p_job;
  RETURN true;
END;
$$;
--> statement-breakpoint
CREATE FUNCTION defer_dialogue_recovery(p_job uuid) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  UPDATE public.jobs SET updated_at=clock_timestamp()
    WHERE id=p_job AND billing_details->>'schema_version'='2'
      AND billing_details->>'provider'='gemini'
      AND status IN ('ACCEPTED','PROCESSING','RECONCILING');
$$;
--> statement-breakpoint
CREATE FUNCTION resolve_dialogue_dead_letter(p_job uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  job public.jobs%ROWTYPE;
  attempt public.job_attempts%ROWTYPE;
  disposition text;
BEGIN
  job := public.lock_dialogue_job(p_job);
  IF job.id IS NULL THEN
    disposition := 'MISSING';
  ELSIF job.status IN ('COMPLETED','FAILED') THEN
    disposition := 'TERMINAL';
  ELSIF job.lease_expires_at > clock_timestamp() THEN
    disposition := 'ACTIVE_LEASE';
  ELSE
    IF job.current_attempt_id IS NULL THEN
      PERFORM public.release_mock_job_hold(job,'DLQ_EXHAUSTED');
    ELSE
      SELECT * INTO STRICT attempt FROM public.job_attempts
        WHERE job_id=p_job AND id=job.current_attempt_id FOR UPDATE;
      UPDATE public.dialogue_calls SET state='UNKNOWN'
        WHERE attempt_id=attempt.id AND state='SUBMITTING';
      PERFORM public.close_dialogue_work(job,attempt,'DLQ_EXHAUSTED',NULL);
    END IF;
    disposition := 'REFUNDED';
  END IF;
  INSERT INTO public.admin_audit(action,target_type,target_id,reason)
    VALUES ('JOB_DEAD_LETTER','job',p_job::text,disposition);
  RETURN disposition;
END;
$$;
--> statement-breakpoint
CREATE FUNCTION reconcile_dialogue_cost(
  p_actor uuid, p_job uuid, p_attempt uuid, p_ordinal integer,
  p_input_tokens integer, p_output_tokens integer, p_evidence text
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  job public.jobs%ROWTYPE;
  attempt public.job_attempts%ROWTYPE;
  call public.dialogue_calls%ROWTYPE;
  actual bigint;
BEGIN
  IF p_actor IS NULL OR p_evidence IS NULL OR p_evidence !~ '^[A-Za-z0-9._:-]{1,100}$'
    OR p_input_tokens IS NULL OR p_input_tokens NOT BETWEEN 0 AND 100000000
    OR p_output_tokens IS NULL OR p_output_tokens NOT BETWEEN 0 AND 100000000 THEN
    RAISE EXCEPTION 'invalid dialogue cost evidence';
  END IF;

  job := public.lock_dialogue_job(p_job);
  IF job.id IS NULL OR job.current_attempt_id IS DISTINCT FROM p_attempt
    OR job.status NOT IN ('RECONCILING','FAILED') THEN RETURN false; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.platform_admins a JOIN public.users u ON u.id=a.user_id
    WHERE a.user_id=p_actor AND a.is_active AND u.is_active FOR SHARE OF a,u
  ) THEN RAISE EXCEPTION 'active platform administrator required'; END IF;
  SELECT * INTO STRICT attempt FROM public.job_attempts WHERE id=p_attempt AND job_id=p_job FOR UPDATE;
  SELECT * INTO call FROM public.dialogue_calls WHERE attempt_id=p_attempt AND ordinal=p_ordinal FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  IF call.state <> 'UNKNOWN' THEN
    RETURN EXISTS (
      SELECT 1 FROM public.admin_audit WHERE action='DIALOGUE_COST_RECONCILED'
        AND target_type='dialogue_call' AND target_id=p_attempt::text || ':' || p_ordinal
        AND details->>'evidence_id'=p_evidence
    ) AND call.input_tokens IS NOT DISTINCT FROM p_input_tokens AND call.output_tokens IS NOT DISTINCT FROM p_output_tokens;
  END IF;

  actual := ceil((p_input_tokens::numeric * (job.billing_details #>> '{policy,gemini,input_micro_usd_per_million}')::numeric
       + p_output_tokens::numeric * (job.billing_details #>> '{policy,gemini,output_micro_usd_per_million}')::numeric) / 1000000)::bigint;
  PERFORM 1 FROM public.provider_controls WHERE provider='gemini' FOR UPDATE;
  UPDATE public.platform_budgets SET reserved_micro_usd=reserved_micro_usd-call.hold_micro_usd,
    committed_micro_usd=committed_micro_usd+actual
    WHERE month=attempt.budget_month AND reserved_micro_usd>=call.hold_micro_usd;
  IF NOT FOUND THEN RAISE EXCEPTION 'invalid dialogue exposure'; END IF;
  UPDATE public.dialogue_calls SET state='REJECTED',actual_micro_usd=actual,
    input_tokens=p_input_tokens,output_tokens=p_output_tokens WHERE attempt_id=p_attempt AND ordinal=p_ordinal;
  UPDATE public.job_attempts SET cost_status='CONFIRMED',exposure_micro_usd=exposure_micro_usd-call.hold_micro_usd,
    actual_cost_micro_usd=coalesce(actual_cost_micro_usd,0)+actual WHERE id=p_attempt;
  IF actual > call.hold_micro_usd OR p_input_tokens > 8192
    OR p_output_tokens > (job.billing_details->'calls'->p_ordinal->>'max_output_tokens')::integer THEN
    PERFORM public.record_generation_provider_incident('gemini','PROVIDER_COST_OVERAGE',p_attempt);
  END IF;
  INSERT INTO public.admin_audit(actor_user_id,action,target_type,target_id,details)
    VALUES (p_actor,'DIALOGUE_COST_RECONCILED','dialogue_call',p_attempt::text || ':' || p_ordinal,
      jsonb_build_object('job_id',p_job,'evidence_id',p_evidence,'actual_micro_usd',actual::text));
  RETURN true;
END;
$$;
--> statement-breakpoint
CREATE FUNCTION protect_dialogue_cost_receipts() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF current_user <> (SELECT pg_get_userbyid(proowner) FROM pg_proc WHERE oid =
    'public.reconcile_dialogue_cost(uuid,uuid,uuid,integer,integer,integer,text)'::regprocedure)
  THEN RAISE EXCEPTION 'dialogue cost receipts require the reconciliation owner' USING ERRCODE='42501'; END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER protect_dialogue_cost_receipts BEFORE INSERT ON admin_audit
  FOR EACH ROW WHEN (NEW.action='DIALOGUE_COST_RECONCILED')
  EXECUTE FUNCTION protect_dialogue_cost_receipts();
--> statement-breakpoint
REVOKE ALL ON FUNCTION claim_dialogue_wake(uuid,integer), record_dialogue_wake(uuid,timestamptz),
  defer_dialogue_recovery(uuid), resolve_dialogue_dead_letter(uuid), protect_dialogue_cost_receipts(),
  reconcile_dialogue_cost(uuid,uuid,uuid,integer,integer,integer,text) FROM PUBLIC;
