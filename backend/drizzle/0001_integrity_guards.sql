CREATE FUNCTION forbid_update_delete() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append-only; % is not allowed', TG_TABLE_NAME, TG_OP;
END;
$$;
--> statement-breakpoint
CREATE FUNCTION set_updated_at() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE FUNCTION organizations_kind_is_fixed() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.kind IS DISTINCT FROM OLD.kind THEN
    RAISE EXCEPTION 'organizations.kind cannot be changed';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER organizations_kind_fixed
  BEFORE UPDATE OF kind ON organizations
  FOR EACH ROW EXECUTE FUNCTION organizations_kind_is_fixed();
--> statement-breakpoint
CREATE FUNCTION users_home_org_must_be_personal() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM organizations WHERE id = NEW.org_id AND kind = 'PERSONAL') THEN
    RAISE EXCEPTION 'users.org_id must point to a PERSONAL organization';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER users_home_org_personal
  BEFORE INSERT OR UPDATE OF org_id ON users
  FOR EACH ROW EXECUTE FUNCTION users_home_org_must_be_personal();
--> statement-breakpoint
CREATE FUNCTION memberships_personal_org_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM organizations WHERE id = NEW.org_id AND kind = 'PERSONAL')
     AND (NEW.role <> 'OWNER'
          OR NOT EXISTS (SELECT 1 FROM users WHERE id = NEW.user_id AND org_id = NEW.org_id))
  THEN
    RAISE EXCEPTION 'a PERSONAL organization has exactly one member: its owner';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER memberships_personal_org_guard
  BEFORE INSERT OR UPDATE OF org_id, user_id, role ON memberships
  FOR EACH ROW EXECUTE FUNCTION memberships_personal_org_guard();
--> statement-breakpoint
CREATE FUNCTION pricing_rules_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'pricing_rules rows cannot be deleted; disable the rule instead';
  END IF;
  IF (to_jsonb(NEW) - 'enabled' - 'updated_at') IS DISTINCT FROM (to_jsonb(OLD) - 'enabled' - 'updated_at') THEN
    RAISE EXCEPTION 'pricing_rules: only "enabled" may change; add a version to pricing_rule_ledger to change a price';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER pricing_rules_guard
  BEFORE UPDATE OR DELETE ON pricing_rules
  FOR EACH ROW EXECUTE FUNCTION pricing_rules_guard();
--> statement-breakpoint
CREATE TRIGGER pricing_rule_ledger_append_only
  BEFORE UPDATE OR DELETE ON pricing_rule_ledger
  FOR EACH ROW EXECUTE FUNCTION forbid_update_delete();
--> statement-breakpoint
CREATE FUNCTION pricing_rule_ledger_multiplier_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  rule_unit text;
BEGIN
  SELECT billing_unit INTO rule_unit FROM pricing_rules WHERE id = NEW.pricing_rule_id;
  IF (rule_unit = 'PER_OUTPUT_MINUTE') <> (NEW.output_ms_per_input_token IS NOT NULL) THEN
    RAISE EXCEPTION 'output_ms_per_input_token is required for per-minute prices (tts, sfx, bgm) and must be empty for per-item prices (voice_design)';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER pricing_rule_ledger_multiplier_guard
  BEFORE INSERT ON pricing_rule_ledger
  FOR EACH ROW EXECUTE FUNCTION pricing_rule_ledger_multiplier_guard();
--> statement-breakpoint
CREATE TRIGGER credit_ledger_append_only
  BEFORE UPDATE OR DELETE ON credit_ledger
  FOR EACH ROW EXECUTE FUNCTION forbid_update_delete();
--> statement-breakpoint
CREATE TRIGGER admin_audit_append_only
  BEFORE UPDATE OR DELETE ON admin_audit
  FOR EACH ROW EXECUTE FUNCTION forbid_update_delete();
--> statement-breakpoint
ALTER TABLE users
  ADD CONSTRAINT users_home_membership_fk
  FOREIGN KEY (org_id, id) REFERENCES memberships (org_id, user_id)
  DEFERRABLE INITIALLY DEFERRED;
--> statement-breakpoint
ALTER TABLE jobs
  ADD CONSTRAINT jobs_current_attempt_fk
  FOREIGN KEY (current_attempt_id, id) REFERENCES job_attempts (id, job_id);
--> statement-breakpoint
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'organizations', 'users', 'memberships', 'platform_admins', 'projects',
    'pricing_rules', 'platform_budgets', 'credit_accounts',
    'jobs', 'job_attempts', 'assets'
  ] LOOP
    EXECUTE format(
      'CREATE TRIGGER %I BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION set_updated_at()',
      t || '_set_updated_at', t);
  END LOOP;
END;
$$;
--> statement-breakpoint
CREATE FUNCTION guard_projects() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.id, NEW.org_id) IS DISTINCT FROM (OLD.id, OLD.org_id) THEN
    RAISE EXCEPTION 'immutable project identity';
  END IF;
  IF NEW.status <> OLD.status AND NOT (
    (OLD.status = 'ACTIVE' AND NEW.status IN ('ARCHIVED','TRASHED')) OR
    (OLD.status = 'ARCHIVED' AND NEW.status IN ('ACTIVE','TRASHED')) OR
    (OLD.status = 'TRASHED' AND NEW.status IN (OLD.prior_status,'PURGE_PENDING')) OR
    (OLD.status = 'PURGE_PENDING' AND NEW.status = 'DELETED')
  ) THEN RAISE EXCEPTION 'invalid project transition'; END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER projects_integrity BEFORE UPDATE ON projects FOR EACH ROW EXECUTE FUNCTION guard_projects();
--> statement-breakpoint
CREATE FUNCTION guard_job_identity() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.id, NEW.org_id, NEW.project_id, NEW.requested_by) IS DISTINCT FROM
     (OLD.id, OLD.org_id, OLD.project_id, OLD.requested_by) THEN
    RAISE EXCEPTION 'immutable job identity';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER jobs_identity BEFORE UPDATE ON jobs FOR EACH ROW EXECUTE FUNCTION guard_job_identity();
--> statement-breakpoint
CREATE FUNCTION guard_assets() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.id, NEW.org_id, NEW.job_id, NEW.attempt_id) IS DISTINCT FROM
     (OLD.id, OLD.org_id, OLD.job_id, OLD.attempt_id) THEN
    RAISE EXCEPTION 'immutable asset identity';
  END IF;
  IF NEW.deletion_status <> OLD.deletion_status AND NOT (
    (OLD.deletion_status = 'ACTIVE' AND NEW.deletion_status = 'TRASHED') OR
    (OLD.deletion_status = 'TRASHED' AND NEW.deletion_status IN ('ACTIVE','PURGE_PENDING')) OR
    (OLD.deletion_status = 'PURGE_PENDING' AND NEW.deletion_status = 'DELETED')
  ) THEN RAISE EXCEPTION 'invalid asset transition'; END IF;
  IF (NEW.s3_key, NEW.bytes, NEW.checksum_sha256, NEW.mime_type) IS DISTINCT FROM
     (OLD.s3_key, OLD.bytes, OLD.checksum_sha256, OLD.mime_type)
     AND NOT (OLD.deletion_status = 'PURGE_PENDING' AND NEW.deletion_status = 'DELETED'
              AND NEW.s3_key IS NULL AND NEW.bytes IS NULL AND NEW.checksum_sha256 IS NULL AND NEW.mime_type IS NULL) THEN
    RAISE EXCEPTION 'immutable physical file';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER assets_integrity BEFORE UPDATE ON assets FOR EACH ROW EXECUTE FUNCTION guard_assets();
