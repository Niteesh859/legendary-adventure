-- A dead-lettered dialogue job whose audio may already be in storage is not
-- refunded blind. When the output path could claim it (a METERED call that the
-- next checkpoint claim would recover, or a fully checkpointed SUCCEEDED
-- attempt awaiting finalization), the job is left PROCESSING with its hold and
-- returned as DEFERRED. The repair sweep then wakes it, and the executor checks
-- storage: stored audio is checkpointed or settled, a missing segment refunds
-- at once. recover_dialogue_execution still fails the job when its
-- reconciliation window ends. Every other case is unchanged from 0019.
CREATE OR REPLACE FUNCTION resolve_dialogue_dead_letter(p_job uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  job public.jobs%ROWTYPE;
  attempt public.job_attempts%ROWTYPE;
  call public.dialogue_calls%ROWTYPE;
  pending boolean;
  stored boolean;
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
      disposition := 'REFUNDED';
    ELSE
      SELECT * INTO STRICT attempt FROM public.job_attempts
        WHERE job_id=p_job AND id=job.current_attempt_id FOR UPDATE;
      SELECT * INTO call FROM public.dialogue_calls WHERE attempt_id=attempt.id AND state<>'READY'
        ORDER BY ordinal LIMIT 1 FOR UPDATE;
      pending := FOUND;
      -- Exactly the states claim_dialogue_output turns into a storage check.
      stored := job.status='PROCESSING' AND CASE WHEN pending
        THEN call.state='METERED' AND attempt.phase<>'SUCCEEDED'
          AND (SELECT coalesce(sum(frames),0) FROM public.dialogue_calls
            WHERE attempt_id=attempt.id AND state='READY') < 12960000
        ELSE attempt.phase='SUCCEEDED' END;
      IF stored THEN
        disposition := 'DEFERRED';
      ELSE
        UPDATE public.dialogue_calls SET state='UNKNOWN'
          WHERE attempt_id=attempt.id AND state='SUBMITTING';
        PERFORM public.close_dialogue_work(job,attempt,'DLQ_EXHAUSTED',NULL);
        disposition := 'REFUNDED';
      END IF;
    END IF;
  END IF;
  INSERT INTO public.admin_audit(action,target_type,target_id,reason)
    VALUES ('JOB_DEAD_LETTER','job',p_job::text,disposition);
  RETURN disposition;
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION resolve_dialogue_dead_letter(uuid) FROM PUBLIC;
