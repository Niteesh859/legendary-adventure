-- Existing financial evidence is authoritative. Leave fixture jobs without ledger evidence alone.
INSERT INTO credit_reservations (job_id, org_id, authorized_amount, settled_amount, status)
SELECT j.id, j.org_id, r.reserved_delta,
       CASE WHEN t.kind = 'SETTLE' THEN -t.reserved_delta - t.available_delta END,
       CASE t.kind WHEN 'SETTLE' THEN 'SETTLED' WHEN 'RELEASE' THEN 'RELEASED' ELSE 'RESERVED' END
FROM jobs j
JOIN credit_ledger r ON r.job_id = j.id AND r.org_id = j.org_id AND r.kind = 'RESERVE'
LEFT JOIN credit_ledger t ON t.job_id = j.id AND t.org_id = j.org_id AND t.kind IN ('SETTLE', 'RELEASE')
WHERE r.reserved_delta = j.reserved_credits
  AND (
    (j.status = 'COMPLETED' AND t.kind = 'SETTLE' AND t.reserved_delta = -r.reserved_delta
      AND j.charged_credits = -t.reserved_delta - t.available_delta)
    OR (j.status = 'FAILED' AND t.kind = 'RELEASE' AND t.reserved_delta = -r.reserved_delta)
    OR (j.status IN ('ACCEPTED', 'PROCESSING', 'RECONCILING') AND t.id IS NULL)
  );
--> statement-breakpoint
CREATE FUNCTION guard_job_admission() RETURNS trigger LANGUAGE plpgsql AS $$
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
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER jobs_admission_guard BEFORE UPDATE ON jobs
FOR EACH ROW EXECUTE FUNCTION guard_job_admission();
--> statement-breakpoint
-- The API already holds the org lock. Share this row with future provider pause transactions.
CREATE FUNCTION lock_mock_provider() RETURNS boolean
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT COALESCE((SELECT enabled FROM public.provider_controls
                   WHERE provider = 'mock' FOR SHARE), false);
$$;
--> statement-breakpoint
CREATE FUNCTION reserve_job_credits(p_job uuid, p_org uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  admitted public.jobs%ROWTYPE;
BEGIN
  SELECT * INTO STRICT admitted FROM public.jobs
  WHERE id = p_job AND org_id = p_org AND status = 'ACCEPTED' FOR UPDATE;

  UPDATE public.credit_accounts
  SET available = available - admitted.reserved_credits,
      reserved = reserved + admitted.reserved_credits
  WHERE org_id = p_org AND available >= admitted.reserved_credits
    AND reserved <= 9223372036854775807 - admitted.reserved_credits;
  IF NOT FOUND THEN RETURN false; END IF;

  INSERT INTO public.credit_reservations (job_id, org_id, authorized_amount)
  VALUES (p_job, p_org, admitted.reserved_credits);
  INSERT INTO public.credit_ledger
    (org_id, job_id, kind, available_delta, reserved_delta, operation_key, actor_type, actor_user_id)
  VALUES (p_org, p_job, 'RESERVE', -admitted.reserved_credits, admitted.reserved_credits,
          'reserve:' || p_job::text, 'USER', admitted.requested_by);
  RETURN true;
END;
$$;
--> statement-breakpoint
CREATE FUNCTION record_manual_credit_grant(
  p_org uuid, p_actor uuid, p_amount bigint, p_key text, p_reason text, p_request uuid
) RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  grant_id bigint;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.platform_admins a JOIN public.users u ON u.id = a.user_id
    WHERE u.id = p_actor AND a.is_active AND u.is_active
  ) THEN RAISE EXCEPTION 'active platform administrator required'; END IF;
  IF p_amount IS NULL OR p_amount <= 0 THEN RAISE EXCEPTION 'positive grant required'; END IF;

  UPDATE public.credit_accounts SET available = available + p_amount
  WHERE org_id = p_org AND available::numeric + reserved + p_amount <= 9223372036854775807;
  IF NOT FOUND THEN RETURN NULL; END IF;

  INSERT INTO public.credit_ledger
    (org_id, kind, available_delta, reserved_delta, operation_key, actor_type, actor_user_id, reason_code)
  VALUES (p_org, 'GRANT', p_amount, 0,
          'manual-grant:' || p_org::text || ':' || p_actor::text || ':' || p_key,
          'ADMIN', p_actor, 'MANUAL_GRANT')
  RETURNING id INTO grant_id;

  INSERT INTO public.admin_audit
    (actor_user_id, action, target_type, target_id, reason, correlation_id, details)
  VALUES (p_actor, 'CREDIT_GRANT', 'credit_grant', grant_id::text, p_reason, p_request::text,
          jsonb_build_object('org_id', p_org, 'credits', p_amount::text));
  RETURN grant_id;
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION lock_mock_provider(), reserve_job_credits(uuid, uuid),
  record_manual_credit_grant(uuid, uuid, bigint, text, text, uuid) FROM PUBLIC;
