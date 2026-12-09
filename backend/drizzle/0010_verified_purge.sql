CREATE FUNCTION advance_project_purge(p_org uuid, p_project uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  PERFORM 1 FROM public.organizations WHERE id = p_org FOR UPDATE;
  UPDATE public.projects SET status = 'PURGE_PENDING'
    WHERE id = p_project AND org_id = p_org AND status = 'TRASHED'
      AND purge_after <= clock_timestamp()
      AND NOT EXISTS (SELECT 1 FROM public.jobs WHERE org_id = p_org AND project_id = p_project
        AND status IN ('ACCEPTED','PROCESSING','RECONCILING'));
  RETURN FOUND;
END;
$$;
--> statement-breakpoint
CREATE FUNCTION advance_asset_purge(p_org uuid, p_asset uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  PERFORM 1 FROM public.organizations WHERE id = p_org FOR UPDATE;
  UPDATE public.assets AS a SET deletion_status = 'PURGE_PENDING'
    WHERE a.id = p_asset AND a.org_id = p_org AND a.deletion_status = 'TRASHED'
      AND a.media_type = 'audio'
      AND (a.purge_after <= clock_timestamp() OR EXISTS (
        SELECT 1 FROM public.projects p WHERE p.org_id = p_org AND p.id = a.trashed_by_project
          AND p.status = 'PURGE_PENDING'));
  RETURN FOUND;
END;
$$;
--> statement-breakpoint
-- Irreversible or terminal states protect physical work across transactions.
-- An orphan check retains creative input until an explicit asset/project erasure applies.
CREATE FUNCTION lock_storage_cleanup(p_job uuid) RETURNS text
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  job public.jobs%ROWTYPE;
  asset public.assets%ROWTYPE;
  prefix text;
BEGIN
  SELECT * INTO job FROM public.jobs WHERE id = p_job;
  IF NOT FOUND THEN RETURN NULL; END IF;
  PERFORM 1 FROM public.organizations WHERE id = job.org_id FOR UPDATE;
  IF job.project_id IS NOT NULL THEN
    PERFORM 1 FROM public.projects WHERE id = job.project_id AND org_id = job.org_id FOR SHARE;
  END IF;
  SELECT * INTO job FROM public.jobs WHERE id = p_job FOR UPDATE;
  IF job.status NOT IN ('COMPLETED','FAILED') OR job.lease_expires_at > clock_timestamp()
  THEN RETURN NULL; END IF;

  SELECT * INTO asset FROM public.assets WHERE job_id = p_job AND org_id = job.org_id FOR UPDATE;
  prefix := 'org/' || job.org_id || '/jobs/' || job.id || '/attempts/';
  IF asset.id IS NOT NULL AND (
    asset.media_type <> 'audio' OR asset.deletion_status NOT IN ('PURGE_PENDING','DELETED')
    OR (asset.s3_key IS NOT NULL AND asset.s3_key <> prefix || asset.attempt_id || '/original.wav')
  ) THEN RETURN NULL; END IF;
  IF EXISTS (SELECT 1 FROM public.job_attempts a WHERE a.job_id = p_job AND (
       (a.result_s3_key IS NOT NULL AND a.result_s3_key <> prefix || a.id || '/original.wav')
       OR (a.manifest_s3_key IS NOT NULL AND a.manifest_s3_key <> prefix || a.id || '/manifest.json')
     )) THEN RETURN NULL; END IF;

  IF asset.deletion_status = 'PURGE_PENDING'
    OR (asset.id IS NULL AND EXISTS (SELECT 1 FROM public.projects
        WHERE id = job.project_id AND org_id = job.org_id AND status = 'PURGE_PENDING'))
  THEN RETURN 'erase'; END IF;

  IF (job.status = 'FAILED' OR asset.deletion_status = 'DELETED')
    AND job.finished_at <= clock_timestamp() - interval '1 hour'
    AND (job.storage_cleared_at IS NULL OR job.storage_cleared_at <= clock_timestamp() - interval '1 hour')
  THEN RETURN 'orphan'; END IF;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE FUNCTION begin_storage_cleanup(p_job uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  mode text;
BEGIN
  mode := public.lock_storage_cleanup(p_job);
  -- Rotate failed items behind other pending jobs without recording successful deletion.
  IF mode IS NOT NULL THEN
    UPDATE public.jobs SET updated_at = clock_timestamp() WHERE id = p_job;
  END IF;
  RETURN mode;
END;
$$;
--> statement-breakpoint
CREATE FUNCTION finish_storage_cleanup(p_job uuid, p_mode text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF p_mode IS NULL OR public.lock_storage_cleanup(p_job) IS DISTINCT FROM p_mode THEN
    RETURN false;
  END IF;
  UPDATE public.job_attempts SET result_s3_key = NULL, manifest_s3_key = NULL
    WHERE job_id = p_job AND (result_s3_key IS NOT NULL OR manifest_s3_key IS NOT NULL);
  IF p_mode = 'erase' THEN
    UPDATE public.assets SET deletion_status = 'DELETED', deleted_at = clock_timestamp(),
      title = NULL, details = '{}'::jsonb, s3_key = NULL, mime_type = NULL,
      bytes = NULL, checksum_sha256 = NULL, trashed_by_project = NULL
      WHERE job_id = p_job AND deletion_status = 'PURGE_PENDING';
    UPDATE public.jobs SET normalized_input = NULL, storage_cleared_at = clock_timestamp() WHERE id = p_job;
  ELSE
    UPDATE public.jobs SET storage_cleared_at = clock_timestamp() WHERE id = p_job;
  END IF;
  RETURN true;
END;
$$;
--> statement-breakpoint
CREATE FUNCTION finish_project_purge(p_org uuid, p_project uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  PERFORM 1 FROM public.organizations WHERE id = p_org FOR UPDATE;
  UPDATE public.projects SET status = 'DELETED', name = NULL, description = NULL,
      prior_status = NULL, deleted_at = clock_timestamp()
    WHERE id = p_project AND org_id = p_org AND status = 'PURGE_PENDING'
      AND NOT EXISTS (SELECT 1 FROM public.assets WHERE org_id = p_org
        AND trashed_by_project = p_project AND deletion_status <> 'DELETED')
      AND NOT EXISTS (
        SELECT 1 FROM public.jobs j WHERE j.org_id = p_org AND j.project_id = p_project AND (
          j.status IN ('ACCEPTED','PROCESSING','RECONCILING') OR (
            NOT EXISTS (SELECT 1 FROM public.assets a WHERE a.job_id = j.id)
            AND (j.normalized_input IS NOT NULL OR j.storage_cleared_at IS NULL)
          )
        )
      );
  RETURN FOUND;
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION advance_project_purge(uuid, uuid), advance_asset_purge(uuid, uuid),
  lock_storage_cleanup(uuid), begin_storage_cleanup(uuid), finish_storage_cleanup(uuid, text),
  finish_project_purge(uuid, uuid) FROM PUBLIC;
