ALTER TABLE "jobs" ADD COLUMN "original_input" jsonb;
--> statement-breakpoint
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_original_input_check"
  CHECK (original_input IS NULL OR (normalized_input IS NOT NULL AND jsonb_typeof(original_input) = 'object'));
--> statement-breakpoint
CREATE OR REPLACE FUNCTION guard_job_admission() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.service, NEW.request_digest, NEW.digest_key_version, NEW.idempotency_key,
      NEW.pricing_rule_id, NEW.pricing_version, NEW.reserved_credits,
      NEW.max_authorized_credits, NEW.billing_details)
    IS DISTINCT FROM
     (OLD.service, OLD.request_digest, OLD.digest_key_version, OLD.idempotency_key,
      OLD.pricing_rule_id, OLD.pricing_version, OLD.reserved_credits,
      OLD.max_authorized_credits, OLD.billing_details)
  THEN RAISE EXCEPTION 'immutable job admission terms'; END IF;
  IF NEW.normalized_input IS NOT NULL AND NEW.normalized_input IS DISTINCT FROM OLD.normalized_input
  THEN RAISE EXCEPTION 'job input may only be erased'; END IF;
  IF NEW.original_input IS DISTINCT FROM OLD.original_input AND (
    NEW.original_input IS NOT NULL OR NEW.normalized_input IS NOT NULL
    OR NEW.status NOT IN ('COMPLETED','FAILED') OR NEW.storage_cleared_at IS NULL
    OR NEW.storage_cleared_at IS NOT DISTINCT FROM OLD.storage_cleared_at
  ) THEN RAISE EXCEPTION 'original job input may only be erased with verified cleanup'; END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION finish_storage_cleanup(p_job uuid, p_mode text) RETURNS boolean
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
    UPDATE public.jobs SET normalized_input = NULL, original_input = NULL,
      storage_cleared_at = clock_timestamp() WHERE id = p_job;
  ELSE
    UPDATE public.jobs SET storage_cleared_at = clock_timestamp() WHERE id = p_job;
  END IF;
  RETURN true;
END;
$$;
