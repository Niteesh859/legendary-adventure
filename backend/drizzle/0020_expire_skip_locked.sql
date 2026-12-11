-- Dispatch maintenance passes over an overdue job that another session holds
-- locked, instead of waiting for it (DP-04). The lock order is unchanged
-- (organization, then project, then job, as in lock_mock_execution_job); only
-- the final job-row lock skips a held row. A skipped job stays ACCEPTED with
-- its hold and is expired by a later run.
CREATE OR REPLACE FUNCTION expire_mock_admission(p_org uuid, p_job uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  job public.jobs%ROWTYPE;
BEGIN
  SELECT org_id, project_id INTO job.org_id, job.project_id FROM public.jobs
    WHERE id = p_job AND billing_details->>'provider' IN ('mock','gemini')
      AND billing_details->>'schema_version' = '1';
  IF NOT FOUND THEN RETURN false; END IF;
  PERFORM 1 FROM public.organizations WHERE id = job.org_id FOR UPDATE;
  IF job.project_id IS NOT NULL THEN
    PERFORM 1 FROM public.projects WHERE org_id = job.org_id AND id = job.project_id FOR SHARE;
  END IF;
  SELECT * INTO job FROM public.jobs WHERE id = p_job FOR UPDATE SKIP LOCKED;
  IF NOT FOUND THEN RETURN false; END IF;

  IF job.org_id IS DISTINCT FROM p_org OR job.status <> 'ACCEPTED'
    OR job.current_attempt_id IS NOT NULL OR job.execution_token IS NOT NULL
    OR job.dispatch_deadline > clock_timestamp()
  THEN RETURN false; END IF;

  PERFORM public.release_mock_job_hold(job, 'DISPATCH_DEADLINE_EXCEEDED');
  RETURN true;
END;
$$;
