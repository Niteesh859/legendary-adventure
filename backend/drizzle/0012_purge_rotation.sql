CREATE OR REPLACE FUNCTION begin_storage_cleanup(p_job uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  mode text;
BEGIN
  mode := public.lock_storage_cleanup(p_job);
  -- Rotate malformed terminal work once its tenant/job locks have been taken.
  -- A retry observation never records successful deletion.
  UPDATE public.jobs SET updated_at = clock_timestamp()
    WHERE id = p_job AND status IN ('COMPLETED','FAILED');
  RETURN mode;
END;
$$;
