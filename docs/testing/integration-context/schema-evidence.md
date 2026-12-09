# Executable PostgreSQL definitions

Apply the four migrations in journal order to understand the installed schema. The Drizzle declarations follow the SQL. Custom triggers, deferrable constraints and SECURITY DEFINER functions come from the SQL. Indexes here use the default operator classes for their data or expression type when the DDL omits an explicit operator class. The local scripts show the runtime role and fixture semantics. Local connection credentials are redacted where included.

### `backend/drizzle/0000_phase2_schema.sql`

Source lines 1–330.

````sql
CREATE TABLE "admin_audit" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "admin_audit_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"actor_user_id" uuid,
	"action" text NOT NULL,
	"target_type" text NOT NULL,
	"target_id" text,
	"reason" text,
	"correlation_id" text,
	"details" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "assets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"job_id" uuid NOT NULL,
	"attempt_id" uuid NOT NULL,
	"project_id" uuid,
	"media_type" text NOT NULL,
	"s3_key" text,
	"title" text,
	"mime_type" text,
	"bytes" bigint,
	"checksum_sha256" text,
	"deletion_status" text DEFAULT 'ACTIVE' NOT NULL,
	"deletion_requested_at" timestamp with time zone,
	"purge_after" timestamp with time zone,
	"trashed_by_project" uuid,
	"deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"details" jsonb DEFAULT '{}'::jsonb NOT NULL,
	CONSTRAINT "assets_one_per_job_uq" UNIQUE("job_id"),
	CONSTRAINT "assets_s3_key_uq" UNIQUE("s3_key"),
	CONSTRAINT "assets_bytes_check" CHECK (deletion_status = 'DELETED' OR
    (bytes IS NOT NULL AND bytes > 0 AND s3_key IS NOT NULL AND checksum_sha256 IS NOT NULL
      AND mime_type IS NOT NULL AND mime_type = 'audio/wav')),
	CONSTRAINT "assets_trash_origin" CHECK (trashed_by_project IS NULL OR (deletion_status <> 'ACTIVE' AND project_id IS NOT NULL AND project_id = trashed_by_project)),
	CONSTRAINT "assets_purge_after" CHECK ((deletion_status = 'ACTIVE') = (purge_after IS NULL)),
	CONSTRAINT "assets_deletion_status_check" CHECK (deletion_status = ANY (ARRAY['ACTIVE'::text, 'TRASHED'::text, 'PURGE_PENDING'::text, 'DELETED'::text])),
	CONSTRAINT "assets_deletion_requested_ck" CHECK ((deletion_status = 'ACTIVE'::text) = (deletion_requested_at IS NULL)),
	CONSTRAINT "assets_deleted_ck" CHECK ((deletion_status = 'DELETED'::text) = (deleted_at IS NOT NULL)),
	CONSTRAINT "assets_details_object_ck" CHECK (jsonb_typeof(details) = 'object'::text),
	CONSTRAINT "assets_media_type_ck" CHECK (media_type = ANY (ARRAY['audio'::text, 'voice'::text])),
	CONSTRAINT "assets_details_duration_ck" CHECK (deletion_status = 'DELETED' OR (media_type <> ALL (ARRAY['audio'::text, 'voice'::text])) OR
CASE
    WHEN (jsonb_typeof((details -> 'duration_ms'::text)) = 'number'::text) THEN ((((details ->> 'duration_ms'::text))::numeric > (0)::numeric) AND (((details ->> 'duration_ms'::text))::numeric = trunc(((details ->> 'duration_ms'::text))::numeric)))
    ELSE false
END),
	CONSTRAINT "assets_details_voice_ck" CHECK (deletion_status = 'DELETED' OR (media_type <> 'voice'::text) OR (((jsonb_typeof((details -> 'provider_voice_id'::text)) = 'string'::text) AND (length((details ->> 'provider_voice_id'::text)) > 0) AND (jsonb_typeof((details -> 'name'::text)) = 'string'::text) AND ((length((details ->> 'name'::text)) >= 1) AND (length((details ->> 'name'::text)) <= 200))) IS TRUE)),
	CONSTRAINT "assets_details_voices_ck" CHECK ((NOT (details ? 'voices'::text)) OR (jsonb_typeof((details -> 'voices'::text)) = 'array'::text))
);
--> statement-breakpoint
CREATE TABLE "credit_accounts" (
	"org_id" uuid PRIMARY KEY NOT NULL,
	"available" bigint DEFAULT 0 NOT NULL,
	"reserved" bigint DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "credit_accounts_reserved_check" CHECK (reserved >= 0),
	CONSTRAINT "credit_accounts_available_check" CHECK (available >= 0)
);
--> statement-breakpoint
CREATE TABLE "credit_ledger" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "credit_ledger_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"org_id" uuid NOT NULL,
	"job_id" uuid,
	"kind" text NOT NULL,
	"available_delta" bigint NOT NULL,
	"reserved_delta" bigint NOT NULL,
	"operation_key" text NOT NULL,
	"actor_type" text NOT NULL,
	"actor_user_id" uuid,
	"reason_code" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "credit_ledger_operation_uq" UNIQUE("operation_key"),
	CONSTRAINT "credit_ledger_kind_check" CHECK (kind = ANY (ARRAY['GRANT'::text, 'RESERVE'::text, 'SETTLE'::text, 'RELEASE'::text, 'ADJUST'::text])),
	CONSTRAINT "credit_ledger_actor_type_check" CHECK (actor_type = ANY (ARRAY['ADMIN'::text, 'USER'::text, 'SYSTEM'::text])),
	CONSTRAINT "credit_ledger_reason_code_check" CHECK (reason_code ~ '^[A-Z][A-Z0-9_]{1,63}$'::text),
	CONSTRAINT "credit_ledger_nonzero_ck" CHECK ((available_delta <> 0) OR (reserved_delta <> 0)),
	CONSTRAINT "credit_ledger_shape_ck" CHECK (((kind = 'GRANT'::text) AND (available_delta > 0) AND (reserved_delta = 0) AND (job_id IS NULL)) OR ((kind = 'RESERVE'::text) AND (available_delta < 0) AND (reserved_delta = (- available_delta)) AND (job_id IS NOT NULL)) OR ((kind = 'SETTLE'::text) AND (reserved_delta < 0) AND (available_delta >= 0) AND (available_delta <= (- reserved_delta)) AND (job_id IS NOT NULL)) OR ((kind = 'RELEASE'::text) AND (reserved_delta < 0) AND (available_delta = (- reserved_delta)) AND (job_id IS NOT NULL)) OR ((kind = 'ADJUST'::text) AND (reserved_delta = 0) AND (job_id IS NULL))),
	CONSTRAINT "credit_ledger_admin_actions_ck" CHECK ((kind <> ALL (ARRAY['GRANT'::text, 'ADJUST'::text])) OR ((actor_type = 'ADMIN'::text) AND (actor_user_id IS NOT NULL) AND (reason_code IS NOT NULL)))
);
--> statement-breakpoint
CREATE TABLE "job_attempts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"job_id" uuid NOT NULL,
	"phase" text DEFAULT 'PREPARED' NOT NULL,
	"provider_request_id" text,
	"result_s3_key" text,
	"manifest_s3_key" text,
	"usage" jsonb,
	"estimated_cost_micro_usd" bigint,
	"actual_cost_micro_usd" bigint,
	"cost_status" text DEFAULT 'NONE' NOT NULL,
	"budget_month" date,
	"exposure_micro_usd" bigint DEFAULT 0 NOT NULL,
	"failure_code" text,
	"submitted_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "job_attempts_id_job_uq" UNIQUE("id","job_id"),
	CONSTRAINT "job_attempts_phase_check" CHECK (phase = ANY (ARRAY['PREPARED'::text, 'SUBMITTING'::text, 'SUCCEEDED'::text, 'REJECTED'::text, 'UNKNOWN'::text])),
	CONSTRAINT "job_attempts_estimated_cost_micro_usd_check" CHECK (estimated_cost_micro_usd >= 0),
	CONSTRAINT "job_attempts_actual_cost_micro_usd_check" CHECK (actual_cost_micro_usd >= 0),
	CONSTRAINT "job_attempts_cost_status_check" CHECK (cost_status = ANY (ARRAY['NONE'::text, 'EXPOSED'::text, 'CONFIRMED'::text, 'NOT_BILLABLE'::text, 'UNKNOWN'::text])),
	CONSTRAINT "job_attempts_exposure_micro_usd_check" CHECK (exposure_micro_usd >= 0),
	CONSTRAINT "job_attempts_failure_code_check" CHECK (failure_code ~ '^[A-Z][A-Z0-9_]{1,63}$'::text),
	CONSTRAINT "job_attempts_budget_before_submit_ck" CHECK ((phase = 'PREPARED'::text) OR ((budget_month IS NOT NULL) AND (submitted_at IS NOT NULL)))
);
--> statement-breakpoint
CREATE TABLE "jobs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"project_id" uuid,
	"requested_by" uuid NOT NULL,
	"service" text NOT NULL,
	"normalized_input" jsonb,
	"request_digest" text NOT NULL,
	"digest_key_version" integer NOT NULL,
	"idempotency_key" text NOT NULL,
	"pricing_rule_id" uuid NOT NULL,
	"pricing_version" integer NOT NULL,
	"reserved_credits" bigint NOT NULL,
	"charged_credits" bigint,
	"max_authorized_credits" bigint NOT NULL,
	"billing_details" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"status" text DEFAULT 'ACCEPTED' NOT NULL,
	"current_attempt_id" uuid,
	"execution_token" uuid,
	"lease_expires_at" timestamp with time zone,
	"last_dispatch_at" timestamp with time zone,
	"dispatch_deadline" timestamp with time zone NOT NULL,
	"resolution_deadline" timestamp with time zone,
	"safe_error_code" text,
	"internal_error_code" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	CONSTRAINT "jobs_id_org_uq" UNIQUE("id","org_id"),
	CONSTRAINT "jobs_idempotency_uq" UNIQUE("org_id","requested_by","idempotency_key"),
	CONSTRAINT "jobs_idempotency_key_check" CHECK ((length(idempotency_key) >= 1) AND (length(idempotency_key) <= 200)),
	CONSTRAINT "jobs_reserved_credits_check" CHECK (reserved_credits > 0),
	CONSTRAINT "jobs_charged_credits_check" CHECK (charged_credits >= 0),
	CONSTRAINT "jobs_max_authorized_credits_check" CHECK (max_authorized_credits > 0),
	CONSTRAINT "jobs_billing_details_check" CHECK (jsonb_typeof(billing_details) = 'object'::text),
	CONSTRAINT "jobs_status_check" CHECK (status = ANY (ARRAY['ACCEPTED'::text, 'PROCESSING'::text, 'RECONCILING'::text, 'COMPLETED'::text, 'FAILED'::text])),
	CONSTRAINT "jobs_safe_error_code_check" CHECK (safe_error_code ~ '^[A-Z][A-Z0-9_]{1,63}$'::text),
	CONSTRAINT "jobs_internal_error_code_check" CHECK (internal_error_code ~ '^[A-Z][A-Z0-9_]{1,63}$'::text),
	CONSTRAINT "jobs_reserved_within_auth_ck" CHECK (reserved_credits <= max_authorized_credits),
	CONSTRAINT "jobs_charge_within_reserved_ck" CHECK ((charged_credits IS NULL) OR (charged_credits <= reserved_credits)),
	CONSTRAINT "jobs_charged_iff_completed_ck" CHECK ((status = 'COMPLETED'::text) = (charged_credits IS NOT NULL)),
	CONSTRAINT "jobs_processing_has_owner_ck" CHECK ((status <> 'PROCESSING'::text) OR ((execution_token IS NOT NULL) AND (lease_expires_at IS NOT NULL))),
	CONSTRAINT "jobs_reconciling_has_deadline_ck" CHECK ((status <> 'RECONCILING'::text) OR (resolution_deadline IS NOT NULL)),
	CONSTRAINT "jobs_terminal_finished_ck" CHECK ((status = ANY (ARRAY['COMPLETED'::text, 'FAILED'::text])) = (finished_at IS NOT NULL)),
	CONSTRAINT "jobs_failed_has_error_ck" CHECK ((status <> 'FAILED'::text) OR (safe_error_code IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "memberships" (
	"org_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"role" text NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "memberships_pkey" PRIMARY KEY("org_id","user_id"),
	CONSTRAINT "memberships_role_check" CHECK (role = ANY (ARRAY['OWNER'::text, 'MEMBER'::text]))
);
--> statement-breakpoint
CREATE TABLE "organizations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"name" text NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "organizations_kind_check" CHECK (kind = ANY (ARRAY['PERSONAL'::text, 'TEAM'::text])),
	CONSTRAINT "organizations_name_check" CHECK ((length(name) >= 1) AND (length(name) <= 200))
);
--> statement-breakpoint
CREATE TABLE "platform_admins" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"granted_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "platform_budgets" (
	"month" date PRIMARY KEY NOT NULL,
	"limit_micro_usd" bigint NOT NULL,
	"committed_micro_usd" bigint DEFAULT 0 NOT NULL,
	"reserved_micro_usd" bigint DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "platform_budgets_month_check" CHECK (EXTRACT(day FROM month) = (1)::numeric),
	CONSTRAINT "platform_budgets_limit_micro_usd_check" CHECK (limit_micro_usd >= 0),
	CONSTRAINT "platform_budgets_committed_micro_usd_check" CHECK (committed_micro_usd >= 0),
	CONSTRAINT "platform_budgets_reserved_micro_usd_check" CHECK (reserved_micro_usd >= 0)
);
--> statement-breakpoint
CREATE TABLE "pricing_rule_ledger" (
	"pricing_rule_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"credits_per_unit" bigint NOT NULL,
	"output_ms_per_input_token" integer,
	"provider_cost_micro_usd_per_unit" bigint NOT NULL,
	"reason" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pricing_rule_ledger_pkey" PRIMARY KEY("pricing_rule_id","version"),
	CONSTRAINT "pricing_rule_ledger_version_check" CHECK (version > 0),
	CONSTRAINT "pricing_rule_ledger_credits_per_unit_check" CHECK (credits_per_unit > 0),
	CONSTRAINT "pricing_rule_ledger_output_ms_per_input_token_check" CHECK (output_ms_per_input_token > 0),
	CONSTRAINT "pricing_rule_ledger_provider_cost_micro_usd_per_unit_check" CHECK (provider_cost_micro_usd_per_unit >= 0)
);
--> statement-breakpoint
CREATE TABLE "pricing_rules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"service" text NOT NULL,
	"provider" text NOT NULL,
	"model" text NOT NULL,
	"billing_unit" text NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pricing_rules_id_service_uq" UNIQUE("id","service"),
	CONSTRAINT "pricing_rules_model_uq" UNIQUE("service","model"),
	CONSTRAINT "pricing_rules_service_check" CHECK (service = ANY (ARRAY['tts'::text, 'voice_design'::text, 'sfx'::text, 'bgm'::text])),
	CONSTRAINT "pricing_rules_provider_check" CHECK (provider = ANY (ARRAY['mock'::text, 'gemini'::text, 'openrouter'::text])),
	CONSTRAINT "pricing_rules_billing_unit_check" CHECK (billing_unit = ANY (ARRAY['PER_OUTPUT_MINUTE'::text, 'PER_ITEM'::text])),
	CONSTRAINT "pricing_rules_unit_matches_service_ck" CHECK (((service = ANY (ARRAY['tts'::text, 'sfx'::text, 'bgm'::text])) AND (billing_unit = 'PER_OUTPUT_MINUTE'::text)) OR ((service = 'voice_design'::text) AND (billing_unit = 'PER_ITEM'::text)))
);
--> statement-breakpoint
CREATE TABLE "projects" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"name" text,
	"description" text,
	"status" text DEFAULT 'ACTIVE' NOT NULL,
	"prior_status" text,
	"trashed_at" timestamp with time zone,
	"purge_after" timestamp with time zone,
	"deleted_at" timestamp with time zone,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "projects_id_org_uq" UNIQUE("id","org_id"),
	CONSTRAINT "projects_name_check" CHECK ((status = 'DELETED' AND name IS NULL) OR (status <> 'DELETED' AND name IS NOT NULL AND length(name) BETWEEN 1 AND 200)),
	CONSTRAINT "projects_lifecycle" CHECK (status IN ('ACTIVE','ARCHIVED','TRASHED','PURGE_PENDING','DELETED')
    AND ((status IN ('TRASHED','PURGE_PENDING','DELETED')) = (trashed_at IS NOT NULL AND purge_after IS NOT NULL))
    AND ((status = 'DELETED') = (deleted_at IS NOT NULL))
    AND (status <> 'TRASHED' OR (prior_status IS NOT NULL AND prior_status IN ('ACTIVE','ARCHIVED')))),
	CONSTRAINT "projects_description_check" CHECK ((description IS NULL) OR (length(description) <= 2000))
);
--> statement-breakpoint
CREATE TABLE "provider_controls" (
	"provider" text PRIMARY KEY NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"paused_reason" text,
	"paused_at" timestamp with time zone,
	"updated_by" uuid
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"issuer" text NOT NULL,
	"auth_sub" text NOT NULL,
	"email" text,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "users_org_uq" UNIQUE("org_id"),
	CONSTRAINT "users_identity_uq" UNIQUE("issuer","auth_sub")
);
--> statement-breakpoint
ALTER TABLE "admin_audit" ADD CONSTRAINT "admin_audit_actor_user_id_fkey" FOREIGN KEY ("actor_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assets" ADD CONSTRAINT "assets_job_fk" FOREIGN KEY ("job_id","org_id") REFERENCES "public"."jobs"("id","org_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assets" ADD CONSTRAINT "assets_project_fk" FOREIGN KEY ("project_id","org_id") REFERENCES "public"."projects"("id","org_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assets" ADD CONSTRAINT "assets_attempt_fk" FOREIGN KEY ("attempt_id","job_id") REFERENCES "public"."job_attempts"("id","job_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assets" ADD CONSTRAINT "assets_trashed_by_project_fk" FOREIGN KEY ("trashed_by_project","org_id") REFERENCES "public"."projects"("id","org_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_accounts" ADD CONSTRAINT "credit_accounts_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_ledger" ADD CONSTRAINT "credit_ledger_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."credit_accounts"("org_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_ledger" ADD CONSTRAINT "credit_ledger_actor_user_id_fkey" FOREIGN KEY ("actor_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_ledger" ADD CONSTRAINT "credit_ledger_job_fk" FOREIGN KEY ("job_id","org_id") REFERENCES "public"."jobs"("id","org_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "job_attempts" ADD CONSTRAINT "job_attempts_job_id_fkey" FOREIGN KEY ("job_id") REFERENCES "public"."jobs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "job_attempts" ADD CONSTRAINT "job_attempts_budget_month_fkey" FOREIGN KEY ("budget_month") REFERENCES "public"."platform_budgets"("month") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_requester_member_fk" FOREIGN KEY ("org_id","requested_by") REFERENCES "public"."memberships"("org_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_project_fk" FOREIGN KEY ("project_id","org_id") REFERENCES "public"."projects"("id","org_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_pricing_rule_fk" FOREIGN KEY ("pricing_rule_id","service") REFERENCES "public"."pricing_rules"("id","service") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_pricing_version_fk" FOREIGN KEY ("pricing_rule_id","pricing_version") REFERENCES "public"."pricing_rule_ledger"("pricing_rule_id","version") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform_admins" ADD CONSTRAINT "platform_admins_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform_admins" ADD CONSTRAINT "platform_admins_granted_by_fkey" FOREIGN KEY ("granted_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pricing_rule_ledger" ADD CONSTRAINT "pricing_rule_ledger_pricing_rule_id_fkey" FOREIGN KEY ("pricing_rule_id") REFERENCES "public"."pricing_rules"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pricing_rule_ledger" ADD CONSTRAINT "pricing_rule_ledger_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pricing_rules" ADD CONSTRAINT "pricing_rules_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_creator_member_fk" FOREIGN KEY ("org_id","created_by") REFERENCES "public"."memberships"("org_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "provider_controls" ADD CONSTRAINT "provider_controls_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "admin_audit_target_idx" ON "admin_audit" USING btree ("target_type","target_id","created_at" DESC NULLS FIRST);--> statement-breakpoint
CREATE INDEX "admin_audit_time_idx" ON "admin_audit" USING btree ("created_at" DESC NULLS FIRST);--> statement-breakpoint
CREATE INDEX "assets_deletion_pending_idx" ON "assets" USING btree ("deletion_requested_at") WHERE (deletion_status IN ('TRASHED','PURGE_PENDING'));--> statement-breakpoint
CREATE INDEX "assets_library_idx" ON "assets" USING btree ("org_id","created_at" DESC NULLS FIRST,"id" DESC NULLS FIRST) WHERE (deletion_status = 'ACTIVE'::text);--> statement-breakpoint
CREATE INDEX "assets_project_idx" ON "assets" USING btree ("org_id","project_id","created_at" DESC NULLS FIRST,"id" DESC NULLS FIRST) WHERE ((project_id IS NOT NULL) AND (deletion_status = 'ACTIVE'::text));--> statement-breakpoint
CREATE UNIQUE INDEX "assets_provider_voice_uq" ON "assets" USING btree (((details ->> 'provider_voice_id'::text))) WHERE (media_type = 'voice'::text);--> statement-breakpoint
CREATE INDEX "assets_voices_idx" ON "assets" USING btree ("org_id","created_at" DESC NULLS FIRST,"id" DESC NULLS FIRST) WHERE ((media_type = 'voice'::text) AND (deletion_status = 'ACTIVE'::text));--> statement-breakpoint
CREATE INDEX "assets_purge_due_idx" ON "assets" USING btree ("purge_after") WHERE deletion_status = 'TRASHED';--> statement-breakpoint
CREATE UNIQUE INDEX "credit_ledger_one_reserve_uq" ON "credit_ledger" USING btree ("job_id") WHERE (kind = 'RESERVE'::text);--> statement-breakpoint
CREATE UNIQUE INDEX "credit_ledger_one_terminal_uq" ON "credit_ledger" USING btree ("job_id") WHERE (kind = ANY (ARRAY['SETTLE'::text, 'RELEASE'::text]));--> statement-breakpoint
CREATE INDEX "credit_ledger_org_history_idx" ON "credit_ledger" USING btree ("org_id","id" DESC NULLS FIRST);--> statement-breakpoint
CREATE INDEX "job_attempts_job_idx" ON "job_attempts" USING btree ("job_id");--> statement-breakpoint
CREATE INDEX "job_attempts_open_cost_idx" ON "job_attempts" USING btree ("budget_month") WHERE (cost_status = ANY (ARRAY['EXPOSED'::text, 'UNKNOWN'::text]));--> statement-breakpoint
CREATE INDEX "jobs_accepted_scan_idx" ON "jobs" USING btree ("dispatch_deadline") WHERE (status = 'ACCEPTED'::text);--> statement-breakpoint
CREATE UNIQUE INDEX "jobs_active_per_org_idx" ON "jobs" USING btree ("org_id") WHERE (status = ANY (ARRAY['ACCEPTED'::text, 'PROCESSING'::text]));--> statement-breakpoint
CREATE INDEX "jobs_org_history_idx" ON "jobs" USING btree ("org_id","created_at" DESC NULLS FIRST,"id" DESC NULLS FIRST);--> statement-breakpoint
CREATE INDEX "jobs_processing_scan_idx" ON "jobs" USING btree ("lease_expires_at") WHERE (status = 'PROCESSING'::text);--> statement-breakpoint
CREATE INDEX "jobs_project_idx" ON "jobs" USING btree ("project_id","created_at" DESC NULLS FIRST) WHERE (project_id IS NOT NULL);--> statement-breakpoint
CREATE INDEX "jobs_reconciling_scan_idx" ON "jobs" USING btree ("resolution_deadline") WHERE (status = 'RECONCILING'::text);--> statement-breakpoint
CREATE INDEX "memberships_user_idx" ON "memberships" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "pricing_rules_provider_idx" ON "pricing_rules" USING btree ("provider");--> statement-breakpoint
CREATE UNIQUE INDEX "projects_active_name_uq" ON "projects" USING btree (org_id,lower(name)) WHERE (status = 'ACTIVE');--> statement-breakpoint
CREATE INDEX "projects_org_idx" ON "projects" USING btree ("org_id","created_at" DESC NULLS FIRST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "projects_purge_due_idx" ON "projects" USING btree ("purge_after") WHERE status = 'TRASHED';
````

### `backend/drizzle/0001_integrity_guards.sql`

Source lines 1–182.

````sql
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
````

### `backend/drizzle/0002_phase3_admission.sql`

Source lines 1–15.

````sql
CREATE TABLE "credit_reservations" (
	"job_id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"authorized_amount" bigint NOT NULL,
	"settled_amount" bigint,
	"status" text DEFAULT 'RESERVED' NOT NULL,
	CONSTRAINT "credit_reservations_amount_ck" CHECK (authorized_amount > 0),
	CONSTRAINT "credit_reservations_status_ck" CHECK (
      (status IN ('RESERVED', 'RELEASED') AND settled_amount IS NULL)
      OR (status = 'SETTLED' AND settled_amount IS NOT NULL
          AND settled_amount BETWEEN 0 AND authorized_amount))
);
--> statement-breakpoint
ALTER TABLE "pricing_rule_ledger" ADD COLUMN "estimation_policy" jsonb;--> statement-breakpoint
ALTER TABLE "credit_reservations" ADD CONSTRAINT "credit_reservations_job_fk" FOREIGN KEY ("job_id","org_id") REFERENCES "public"."jobs"("id","org_id") ON DELETE no action ON UPDATE no action;
````

### `backend/drizzle/0003_phase3_admission_guards.sql`

Source lines 1–100.

````sql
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
````

### `backend/drizzle/meta/_journal.json`

Source lines 1–34.

````json
{
  "version": "7",
  "dialect": "postgresql",
  "entries": [
    {
      "idx": 0,
      "version": "7",
      "when": 1796801288514,
      "tag": "0000_phase2_schema",
      "breakpoints": true
    },
    {
      "idx": 1,
      "version": "7",
      "when": 1796801289495,
      "tag": "0001_integrity_guards",
      "breakpoints": true
    },
    {
      "idx": 2,
      "version": "7",
      "when": 1796805622632,
      "tag": "0002_phase3_admission",
      "breakpoints": true
    },
    {
      "idx": 3,
      "version": "7",
      "when": 1796805626482,
      "tag": "0003_phase3_admission_guards",
      "breakpoints": true
    }
  ]
}
````

### `backend/src/database/schema.ts`

Source lines 1–927.

````ts
import {
  pgTable,
  check,
  uuid,
  text,
  boolean,
  timestamp,
  foreignKey,
  unique,
  index,
  uniqueIndex,
  date,
  bigint,
  jsonb,
  integer,
  primaryKey,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

export const organizations = pgTable(
  "organizations",
  {
    id: uuid().defaultRandom().primaryKey().notNull(),
    kind: text().notNull(),
    name: text().notNull(),
    isActive: boolean("is_active").default(true).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
  },
  (_table) => [
    check(
      "organizations_kind_check",
      sql`kind = ANY (ARRAY['PERSONAL'::text, 'TEAM'::text])`,
    ),
    check(
      "organizations_name_check",
      sql`(length(name) >= 1) AND (length(name) <= 200)`,
    ),
  ],
);

export const users = pgTable(
  "users",
  {
    id: uuid().defaultRandom().primaryKey().notNull(),
    orgId: uuid("org_id").notNull(),
    issuer: text().notNull(),
    authSub: text("auth_sub").notNull(),
    email: text(),
    isActive: boolean("is_active").default(true).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.orgId],
      foreignColumns: [organizations.id],
      name: "users_org_id_fkey",
    }),
    unique("users_org_uq").on(table.orgId),
    unique("users_identity_uq").on(table.issuer, table.authSub),
  ],
);

export const platformAdmins = pgTable(
  "platform_admins",
  {
    userId: uuid("user_id").primaryKey().notNull(),
    isActive: boolean("is_active").default(true).notNull(),
    grantedBy: uuid("granted_by"),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.userId],
      foreignColumns: [users.id],
      name: "platform_admins_user_id_fkey",
    }),
    foreignKey({
      columns: [table.grantedBy],
      foreignColumns: [users.id],
      name: "platform_admins_granted_by_fkey",
    }),
  ],
);

export const pricingRules = pgTable(
  "pricing_rules",
  {
    id: uuid().defaultRandom().primaryKey().notNull(),
    service: text().notNull(),
    provider: text().notNull(),
    model: text().notNull(),
    billingUnit: text("billing_unit").notNull(),
    enabled: boolean().default(false).notNull(),
    createdBy: uuid("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("pricing_rules_provider_idx").using(
      "btree",
      table.provider.asc().nullsLast(),
    ),
    foreignKey({
      columns: [table.createdBy],
      foreignColumns: [users.id],
      name: "pricing_rules_created_by_fkey",
    }),
    unique("pricing_rules_id_service_uq").on(table.id, table.service),
    unique("pricing_rules_model_uq").on(table.service, table.model),
    check(
      "pricing_rules_service_check",
      sql`service = ANY (ARRAY['tts'::text, 'voice_design'::text, 'sfx'::text, 'bgm'::text])`,
    ),
    check(
      "pricing_rules_provider_check",
      sql`provider = ANY (ARRAY['mock'::text, 'gemini'::text, 'openrouter'::text])`,
    ),
    check(
      "pricing_rules_billing_unit_check",
      sql`billing_unit = ANY (ARRAY['PER_OUTPUT_MINUTE'::text, 'PER_ITEM'::text])`,
    ),
    check(
      "pricing_rules_unit_matches_service_ck",
      sql`((service = ANY (ARRAY['tts'::text, 'sfx'::text, 'bgm'::text])) AND (billing_unit = 'PER_OUTPUT_MINUTE'::text)) OR ((service = 'voice_design'::text) AND (billing_unit = 'PER_ITEM'::text))`,
    ),
  ],
);

export const projects = pgTable(
  "projects",
  {
    id: uuid().defaultRandom().primaryKey().notNull(),
    orgId: uuid("org_id").notNull(),
    name: text(),
    description: text(),
    status: text().default("ACTIVE").notNull(),
    priorStatus: text("prior_status"),
    trashedAt: timestamp("trashed_at", { withTimezone: true, mode: "string" }),
    purgeAfter: timestamp("purge_after", {
      withTimezone: true,
      mode: "string",
    }),
    deletedAt: timestamp("deleted_at", { withTimezone: true, mode: "string" }),
    createdBy: uuid("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("projects_active_name_uq")
      .using("btree", sql`org_id`, sql`lower(name)`)
      .where(sql`(status = 'ACTIVE')`),
    index("projects_org_idx").using(
      "btree",
      table.orgId.asc().nullsLast(),
      table.createdAt.desc().nullsFirst(),
      table.id.desc(),
    ),
    foreignKey({
      columns: [table.orgId],
      foreignColumns: [organizations.id],
      name: "projects_org_id_fkey",
    }),
    foreignKey({
      columns: [table.orgId, table.createdBy],
      foreignColumns: [memberships.orgId, memberships.userId],
      name: "projects_creator_member_fk",
    }),
    unique("projects_id_org_uq").on(table.id, table.orgId),
    check(
      "projects_name_check",
      sql`(status = 'DELETED' AND name IS NULL) OR (status <> 'DELETED' AND name IS NOT NULL AND length(name) BETWEEN 1 AND 200)`,
    ),
    check(
      "projects_lifecycle",
      sql`status IN ('ACTIVE','ARCHIVED','TRASHED','PURGE_PENDING','DELETED')
    AND ((status IN ('TRASHED','PURGE_PENDING','DELETED')) = (trashed_at IS NOT NULL AND purge_after IS NOT NULL))
    AND ((status = 'DELETED') = (deleted_at IS NOT NULL))
    AND (status <> 'TRASHED' OR (prior_status IS NOT NULL AND prior_status IN ('ACTIVE','ARCHIVED')))`,
    ),
    index("projects_purge_due_idx")
      .on(table.purgeAfter)
      .where(sql`status = 'TRASHED'`),
    check(
      "projects_description_check",
      sql`(description IS NULL) OR (length(description) <= 2000)`,
    ),
  ],
);

export const platformBudgets = pgTable(
  "platform_budgets",
  {
    month: date().primaryKey().notNull(),

    limitMicroUsd: bigint("limit_micro_usd", { mode: "bigint" }).notNull(),

    committedMicroUsd: bigint("committed_micro_usd", { mode: "bigint" })
      .default(sql`0`)
      .notNull(),

    reservedMicroUsd: bigint("reserved_micro_usd", { mode: "bigint" })
      .default(sql`0`)
      .notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
  },
  (_table) => [
    check(
      "platform_budgets_month_check",
      sql`EXTRACT(day FROM month) = (1)::numeric`,
    ),
    check("platform_budgets_limit_micro_usd_check", sql`limit_micro_usd >= 0`),
    check(
      "platform_budgets_committed_micro_usd_check",
      sql`committed_micro_usd >= 0`,
    ),
    check(
      "platform_budgets_reserved_micro_usd_check",
      sql`reserved_micro_usd >= 0`,
    ),
  ],
);

export const creditAccounts = pgTable(
  "credit_accounts",
  {
    orgId: uuid("org_id").primaryKey().notNull(),

    available: bigint({ mode: "bigint" })
      .default(sql`0`)
      .notNull(),

    reserved: bigint({ mode: "bigint" })
      .default(sql`0`)
      .notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.orgId],
      foreignColumns: [organizations.id],
      name: "credit_accounts_org_id_fkey",
    }),
    check("credit_accounts_reserved_check", sql`reserved >= 0`),
    check("credit_accounts_available_check", sql`available >= 0`),
  ],
);

export const jobs = pgTable(
  "jobs",
  {
    id: uuid().defaultRandom().primaryKey().notNull(),
    orgId: uuid("org_id").notNull(),
    projectId: uuid("project_id"),
    requestedBy: uuid("requested_by").notNull(),
    service: text().notNull(),
    normalizedInput: jsonb("normalized_input"),
    requestDigest: text("request_digest").notNull(),
    digestKeyVersion: integer("digest_key_version").notNull(),
    idempotencyKey: text("idempotency_key").notNull(),
    pricingRuleId: uuid("pricing_rule_id").notNull(),
    pricingVersion: integer("pricing_version").notNull(),

    reservedCredits: bigint("reserved_credits", { mode: "bigint" }).notNull(),

    chargedCredits: bigint("charged_credits", { mode: "bigint" }),

    maxAuthorizedCredits: bigint("max_authorized_credits", {
      mode: "bigint",
    }).notNull(),
    billingDetails: jsonb("billing_details").default({}).notNull(),
    status: text().default("ACCEPTED").notNull(),
    currentAttemptId: uuid("current_attempt_id"),
    executionToken: uuid("execution_token"),
    leaseExpiresAt: timestamp("lease_expires_at", {
      withTimezone: true,
      mode: "string",
    }),
    lastDispatchAt: timestamp("last_dispatch_at", {
      withTimezone: true,
      mode: "string",
    }),
    dispatchDeadline: timestamp("dispatch_deadline", {
      withTimezone: true,
      mode: "string",
    }).notNull(),
    resolutionDeadline: timestamp("resolution_deadline", {
      withTimezone: true,
      mode: "string",
    }),
    safeErrorCode: text("safe_error_code"),
    internalErrorCode: text("internal_error_code"),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
    finishedAt: timestamp("finished_at", {
      withTimezone: true,
      mode: "string",
    }),
  },
  (table) => [
    index("jobs_accepted_scan_idx")
      .using("btree", table.dispatchDeadline.asc().nullsLast())
      .where(sql`(status = 'ACCEPTED'::text)`),
    uniqueIndex("jobs_active_per_org_idx")
      .using("btree", table.orgId.asc().nullsLast())
      .where(sql`(status = ANY (ARRAY['ACCEPTED'::text, 'PROCESSING'::text]))`),
    index("jobs_org_history_idx").using(
      "btree",
      table.orgId.asc().nullsLast(),
      table.createdAt.desc().nullsFirst(),
      table.id.desc().nullsFirst(),
    ),
    index("jobs_processing_scan_idx")
      .using("btree", table.leaseExpiresAt.asc().nullsLast())
      .where(sql`(status = 'PROCESSING'::text)`),
    index("jobs_project_idx")
      .using(
        "btree",
        table.projectId.asc().nullsLast(),
        table.createdAt.desc().nullsFirst(),
      )
      .where(sql`(project_id IS NOT NULL)`),
    index("jobs_reconciling_scan_idx")
      .using("btree", table.resolutionDeadline.asc().nullsLast())
      .where(sql`(status = 'RECONCILING'::text)`),
    foreignKey({
      columns: [table.orgId],
      foreignColumns: [organizations.id],
      name: "jobs_org_id_fkey",
    }),
    foreignKey({
      columns: [table.orgId, table.requestedBy],
      foreignColumns: [memberships.orgId, memberships.userId],
      name: "jobs_requester_member_fk",
    }),
    foreignKey({
      columns: [table.projectId, table.orgId],
      foreignColumns: [projects.id, projects.orgId],
      name: "jobs_project_fk",
    }),
    foreignKey({
      columns: [table.pricingRuleId, table.service],
      foreignColumns: [pricingRules.id, pricingRules.service],
      name: "jobs_pricing_rule_fk",
    }),
    foreignKey({
      columns: [table.pricingRuleId, table.pricingVersion],
      foreignColumns: [
        pricingRuleLedger.pricingRuleId,
        pricingRuleLedger.version,
      ],
      name: "jobs_pricing_version_fk",
    }),
    unique("jobs_id_org_uq").on(table.id, table.orgId),
    unique("jobs_idempotency_uq").on(
      table.orgId,
      table.requestedBy,
      table.idempotencyKey,
    ),
    check(
      "jobs_idempotency_key_check",
      sql`(length(idempotency_key) >= 1) AND (length(idempotency_key) <= 200)`,
    ),
    check("jobs_reserved_credits_check", sql`reserved_credits > 0`),
    check("jobs_charged_credits_check", sql`charged_credits >= 0`),
    check("jobs_max_authorized_credits_check", sql`max_authorized_credits > 0`),
    check(
      "jobs_billing_details_check",
      sql`jsonb_typeof(billing_details) = 'object'::text`,
    ),
    check(
      "jobs_status_check",
      sql`status = ANY (ARRAY['ACCEPTED'::text, 'PROCESSING'::text, 'RECONCILING'::text, 'COMPLETED'::text, 'FAILED'::text])`,
    ),
    check(
      "jobs_safe_error_code_check",
      sql`safe_error_code ~ '^[A-Z][A-Z0-9_]{1,63}$'::text`,
    ),
    check(
      "jobs_internal_error_code_check",
      sql`internal_error_code ~ '^[A-Z][A-Z0-9_]{1,63}$'::text`,
    ),
    check(
      "jobs_reserved_within_auth_ck",
      sql`reserved_credits <= max_authorized_credits`,
    ),
    check(
      "jobs_charge_within_reserved_ck",
      sql`(charged_credits IS NULL) OR (charged_credits <= reserved_credits)`,
    ),
    check(
      "jobs_charged_iff_completed_ck",
      sql`(status = 'COMPLETED'::text) = (charged_credits IS NOT NULL)`,
    ),
    check(
      "jobs_processing_has_owner_ck",
      sql`(status <> 'PROCESSING'::text) OR ((execution_token IS NOT NULL) AND (lease_expires_at IS NOT NULL))`,
    ),
    check(
      "jobs_reconciling_has_deadline_ck",
      sql`(status <> 'RECONCILING'::text) OR (resolution_deadline IS NOT NULL)`,
    ),
    check(
      "jobs_terminal_finished_ck",
      sql`(status = ANY (ARRAY['COMPLETED'::text, 'FAILED'::text])) = (finished_at IS NOT NULL)`,
    ),
    check(
      "jobs_failed_has_error_ck",
      sql`(status <> 'FAILED'::text) OR (safe_error_code IS NOT NULL)`,
    ),
  ],
);

export const jobAttempts = pgTable(
  "job_attempts",
  {
    id: uuid().defaultRandom().primaryKey().notNull(),
    jobId: uuid("job_id").notNull(),
    phase: text().default("PREPARED").notNull(),
    providerRequestId: text("provider_request_id"),
    resultS3Key: text("result_s3_key"),
    manifestS3Key: text("manifest_s3_key"),
    usage: jsonb(),

    estimatedCostMicroUsd: bigint("estimated_cost_micro_usd", {
      mode: "bigint",
    }),

    actualCostMicroUsd: bigint("actual_cost_micro_usd", { mode: "bigint" }),
    costStatus: text("cost_status").default("NONE").notNull(),
    budgetMonth: date("budget_month"),

    exposureMicroUsd: bigint("exposure_micro_usd", { mode: "bigint" })
      .default(sql`0`)
      .notNull(),
    failureCode: text("failure_code"),
    submittedAt: timestamp("submitted_at", {
      withTimezone: true,
      mode: "string",
    }),
    finishedAt: timestamp("finished_at", {
      withTimezone: true,
      mode: "string",
    }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("job_attempts_job_idx").using("btree", table.jobId.asc().nullsLast()),
    index("job_attempts_open_cost_idx")
      .using("btree", table.budgetMonth.asc().nullsLast())
      .where(
        sql`(cost_status = ANY (ARRAY['EXPOSED'::text, 'UNKNOWN'::text]))`,
      ),
    foreignKey({
      columns: [table.jobId],
      foreignColumns: [jobs.id],
      name: "job_attempts_job_id_fkey",
    }),
    foreignKey({
      columns: [table.budgetMonth],
      foreignColumns: [platformBudgets.month],
      name: "job_attempts_budget_month_fkey",
    }),
    unique("job_attempts_id_job_uq").on(table.id, table.jobId),
    check(
      "job_attempts_phase_check",
      sql`phase = ANY (ARRAY['PREPARED'::text, 'SUBMITTING'::text, 'SUCCEEDED'::text, 'REJECTED'::text, 'UNKNOWN'::text])`,
    ),
    check(
      "job_attempts_estimated_cost_micro_usd_check",
      sql`estimated_cost_micro_usd >= 0`,
    ),
    check(
      "job_attempts_actual_cost_micro_usd_check",
      sql`actual_cost_micro_usd >= 0`,
    ),
    check(
      "job_attempts_cost_status_check",
      sql`cost_status = ANY (ARRAY['NONE'::text, 'EXPOSED'::text, 'CONFIRMED'::text, 'NOT_BILLABLE'::text, 'UNKNOWN'::text])`,
    ),
    check(
      "job_attempts_exposure_micro_usd_check",
      sql`exposure_micro_usd >= 0`,
    ),
    check(
      "job_attempts_failure_code_check",
      sql`failure_code ~ '^[A-Z][A-Z0-9_]{1,63}$'::text`,
    ),
    check(
      "job_attempts_budget_before_submit_ck",
      sql`(phase = 'PREPARED'::text) OR ((budget_month IS NOT NULL) AND (submitted_at IS NOT NULL))`,
    ),
  ],
);

export const creditReservations = pgTable(
  "credit_reservations",
  {
    jobId: uuid("job_id").primaryKey(),
    orgId: uuid("org_id").notNull(),
    authorizedAmount: bigint("authorized_amount", { mode: "bigint" }).notNull(),
    settledAmount: bigint("settled_amount", { mode: "bigint" }),
    status: text().default("RESERVED").notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.jobId, table.orgId],
      foreignColumns: [jobs.id, jobs.orgId],
      name: "credit_reservations_job_fk",
    }),
    check("credit_reservations_amount_ck", sql`authorized_amount > 0`),
    check(
      "credit_reservations_status_ck",
      sql`
      (status IN ('RESERVED', 'RELEASED') AND settled_amount IS NULL)
      OR (status = 'SETTLED' AND settled_amount IS NOT NULL
          AND settled_amount BETWEEN 0 AND authorized_amount)`,
    ),
  ],
);

export const creditLedger = pgTable(
  "credit_ledger",
  {
    id: bigint({ mode: "bigint" }).primaryKey().generatedAlwaysAsIdentity({
      name: "credit_ledger_id_seq",
      startWith: 1,
      increment: 1,
      minValue: 1,
      cache: 1,
    }),
    orgId: uuid("org_id").notNull(),
    jobId: uuid("job_id"),
    kind: text().notNull(),

    availableDelta: bigint("available_delta", { mode: "bigint" }).notNull(),

    reservedDelta: bigint("reserved_delta", { mode: "bigint" }).notNull(),
    operationKey: text("operation_key").notNull(),
    actorType: text("actor_type").notNull(),
    actorUserId: uuid("actor_user_id"),
    reasonCode: text("reason_code"),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("credit_ledger_one_reserve_uq")
      .using("btree", table.jobId.asc().nullsLast())
      .where(sql`(kind = 'RESERVE'::text)`),
    uniqueIndex("credit_ledger_one_terminal_uq")
      .using("btree", table.jobId.asc().nullsLast())
      .where(sql`(kind = ANY (ARRAY['SETTLE'::text, 'RELEASE'::text]))`),
    index("credit_ledger_org_history_idx").using(
      "btree",
      table.orgId.asc().nullsLast(),
      table.id.desc().nullsFirst(),
    ),
    foreignKey({
      columns: [table.orgId],
      foreignColumns: [creditAccounts.orgId],
      name: "credit_ledger_org_id_fkey",
    }),
    foreignKey({
      columns: [table.actorUserId],
      foreignColumns: [users.id],
      name: "credit_ledger_actor_user_id_fkey",
    }),
    foreignKey({
      columns: [table.jobId, table.orgId],
      foreignColumns: [jobs.id, jobs.orgId],
      name: "credit_ledger_job_fk",
    }),
    unique("credit_ledger_operation_uq").on(table.operationKey),
    check(
      "credit_ledger_kind_check",
      sql`kind = ANY (ARRAY['GRANT'::text, 'RESERVE'::text, 'SETTLE'::text, 'RELEASE'::text, 'ADJUST'::text])`,
    ),
    check(
      "credit_ledger_actor_type_check",
      sql`actor_type = ANY (ARRAY['ADMIN'::text, 'USER'::text, 'SYSTEM'::text])`,
    ),
    check(
      "credit_ledger_reason_code_check",
      sql`reason_code ~ '^[A-Z][A-Z0-9_]{1,63}$'::text`,
    ),
    check(
      "credit_ledger_nonzero_ck",
      sql`(available_delta <> 0) OR (reserved_delta <> 0)`,
    ),
    check(
      "credit_ledger_shape_ck",
      sql`((kind = 'GRANT'::text) AND (available_delta > 0) AND (reserved_delta = 0) AND (job_id IS NULL)) OR ((kind = 'RESERVE'::text) AND (available_delta < 0) AND (reserved_delta = (- available_delta)) AND (job_id IS NOT NULL)) OR ((kind = 'SETTLE'::text) AND (reserved_delta < 0) AND (available_delta >= 0) AND (available_delta <= (- reserved_delta)) AND (job_id IS NOT NULL)) OR ((kind = 'RELEASE'::text) AND (reserved_delta < 0) AND (available_delta = (- reserved_delta)) AND (job_id IS NOT NULL)) OR ((kind = 'ADJUST'::text) AND (reserved_delta = 0) AND (job_id IS NULL))`,
    ),
    check(
      "credit_ledger_admin_actions_ck",
      sql`(kind <> ALL (ARRAY['GRANT'::text, 'ADJUST'::text])) OR ((actor_type = 'ADMIN'::text) AND (actor_user_id IS NOT NULL) AND (reason_code IS NOT NULL))`,
    ),
  ],
);

export const assets = pgTable(
  "assets",
  {
    id: uuid().defaultRandom().primaryKey().notNull(),
    orgId: uuid("org_id").notNull(),
    jobId: uuid("job_id").notNull(),
    attemptId: uuid("attempt_id").notNull(),
    projectId: uuid("project_id"),
    mediaType: text("media_type").notNull(),
    s3Key: text("s3_key"),
    title: text(),
    mimeType: text("mime_type"),

    bytes: bigint({ mode: "bigint" }),
    checksumSha256: text("checksum_sha256"),
    deletionStatus: text("deletion_status").default("ACTIVE").notNull(),
    deletionRequestedAt: timestamp("deletion_requested_at", {
      withTimezone: true,
      mode: "string",
    }),
    purgeAfter: timestamp("purge_after", {
      withTimezone: true,
      mode: "string",
    }),
    trashedByProject: uuid("trashed_by_project"),
    deletedAt: timestamp("deleted_at", { withTimezone: true, mode: "string" }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
    details: jsonb().default({}).notNull(),
  },
  (table) => [
    index("assets_deletion_pending_idx")
      .using("btree", table.deletionRequestedAt.asc().nullsLast())
      .where(sql`(deletion_status IN ('TRASHED','PURGE_PENDING'))`),
    index("assets_library_idx")
      .using(
        "btree",
        table.orgId.asc().nullsLast(),
        table.createdAt.desc().nullsFirst(),
        table.id.desc().nullsFirst(),
      )
      .where(sql`(deletion_status = 'ACTIVE'::text)`),
    index("assets_project_idx")
      .using(
        "btree",
        table.orgId,
        table.projectId.asc().nullsLast(),
        table.createdAt.desc().nullsFirst(),
        table.id.desc().nullsFirst(),
      )
      .where(
        sql`((project_id IS NOT NULL) AND (deletion_status = 'ACTIVE'::text))`,
      ),
    uniqueIndex("assets_provider_voice_uq")
      .using("btree", sql`((details ->> 'provider_voice_id'::text))`)
      .where(sql`(media_type = 'voice'::text)`),
    index("assets_voices_idx")
      .using(
        "btree",
        table.orgId.asc().nullsLast(),
        table.createdAt.desc().nullsFirst(),
        table.id.desc().nullsFirst(),
      )
      .where(
        sql`((media_type = 'voice'::text) AND (deletion_status = 'ACTIVE'::text))`,
      ),
    foreignKey({
      columns: [table.jobId, table.orgId],
      foreignColumns: [jobs.id, jobs.orgId],
      name: "assets_job_fk",
    }),
    foreignKey({
      columns: [table.projectId, table.orgId],
      foreignColumns: [projects.id, projects.orgId],
      name: "assets_project_fk",
    }),
    foreignKey({
      columns: [table.attemptId, table.jobId],
      foreignColumns: [jobAttempts.id, jobAttempts.jobId],
      name: "assets_attempt_fk",
    }),
    unique("assets_one_per_job_uq").on(table.jobId),
    unique("assets_s3_key_uq").on(table.s3Key),
    check(
      "assets_bytes_check",
      sql`deletion_status = 'DELETED' OR
    (bytes IS NOT NULL AND bytes > 0 AND s3_key IS NOT NULL AND checksum_sha256 IS NOT NULL
      AND mime_type IS NOT NULL AND mime_type = 'audio/wav')`,
    ),
    foreignKey({
      columns: [table.trashedByProject, table.orgId],
      foreignColumns: [projects.id, projects.orgId],
      name: "assets_trashed_by_project_fk",
    }),
    check(
      "assets_trash_origin",
      sql`trashed_by_project IS NULL OR (deletion_status <> 'ACTIVE' AND project_id IS NOT NULL AND project_id = trashed_by_project)`,
    ),
    check(
      "assets_purge_after",
      sql`(deletion_status = 'ACTIVE') = (purge_after IS NULL)`,
    ),
    index("assets_purge_due_idx")
      .on(table.purgeAfter)
      .where(sql`deletion_status = 'TRASHED'`),
    check(
      "assets_deletion_status_check",
      sql`deletion_status = ANY (ARRAY['ACTIVE'::text, 'TRASHED'::text, 'PURGE_PENDING'::text, 'DELETED'::text])`,
    ),
    check(
      "assets_deletion_requested_ck",
      sql`(deletion_status = 'ACTIVE'::text) = (deletion_requested_at IS NULL)`,
    ),
    check(
      "assets_deleted_ck",
      sql`(deletion_status = 'DELETED'::text) = (deleted_at IS NOT NULL)`,
    ),
    check(
      "assets_details_object_ck",
      sql`jsonb_typeof(details) = 'object'::text`,
    ),
    check(
      "assets_media_type_ck",
      sql`media_type = ANY (ARRAY['audio'::text, 'voice'::text])`,
    ),
    check(
      "assets_details_duration_ck",
      sql`deletion_status = 'DELETED' OR (media_type <> ALL (ARRAY['audio'::text, 'voice'::text])) OR
CASE
    WHEN (jsonb_typeof((details -> 'duration_ms'::text)) = 'number'::text) THEN ((((details ->> 'duration_ms'::text))::numeric > (0)::numeric) AND (((details ->> 'duration_ms'::text))::numeric = trunc(((details ->> 'duration_ms'::text))::numeric)))
    ELSE false
END`,
    ),
    check(
      "assets_details_voice_ck",
      sql`deletion_status = 'DELETED' OR (media_type <> 'voice'::text) OR (((jsonb_typeof((details -> 'provider_voice_id'::text)) = 'string'::text) AND (length((details ->> 'provider_voice_id'::text)) > 0) AND (jsonb_typeof((details -> 'name'::text)) = 'string'::text) AND ((length((details ->> 'name'::text)) >= 1) AND (length((details ->> 'name'::text)) <= 200))) IS TRUE)`,
    ),
    check(
      "assets_details_voices_ck",
      sql`(NOT (details ? 'voices'::text)) OR (jsonb_typeof((details -> 'voices'::text)) = 'array'::text)`,
    ),
  ],
);

export const adminAudit = pgTable(
  "admin_audit",
  {
    id: bigint({ mode: "bigint" }).primaryKey().generatedAlwaysAsIdentity({
      name: "admin_audit_id_seq",
      startWith: 1,
      increment: 1,
      minValue: 1,
      cache: 1,
    }),
    actorUserId: uuid("actor_user_id"),
    action: text().notNull(),
    targetType: text("target_type").notNull(),
    targetId: text("target_id"),
    reason: text(),
    correlationId: text("correlation_id"),
    details: jsonb().default({}).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("admin_audit_target_idx").using(
      "btree",
      table.targetType.asc().nullsLast(),
      table.targetId.asc().nullsLast(),
      table.createdAt.desc().nullsFirst(),
    ),
    index("admin_audit_time_idx").using(
      "btree",
      table.createdAt.desc().nullsFirst(),
    ),
    foreignKey({
      columns: [table.actorUserId],
      foreignColumns: [users.id],
      name: "admin_audit_actor_user_id_fkey",
    }),
  ],
);

export const memberships = pgTable(
  "memberships",
  {
    orgId: uuid("org_id").notNull(),
    userId: uuid("user_id").notNull(),
    role: text().notNull(),
    isActive: boolean("is_active").default(true).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("memberships_user_idx").using(
      "btree",
      table.userId.asc().nullsLast(),
    ),
    foreignKey({
      columns: [table.orgId],
      foreignColumns: [organizations.id],
      name: "memberships_org_id_fkey",
    }),
    foreignKey({
      columns: [table.userId],
      foreignColumns: [users.id],
      name: "memberships_user_id_fkey",
    }),
    primaryKey({
      columns: [table.orgId, table.userId],
      name: "memberships_pkey",
    }),
    check(
      "memberships_role_check",
      sql`role = ANY (ARRAY['OWNER'::text, 'MEMBER'::text])`,
    ),
  ],
);

export const pricingRuleLedger = pgTable(
  "pricing_rule_ledger",
  {
    pricingRuleId: uuid("pricing_rule_id").notNull(),
    version: integer().notNull(),

    creditsPerUnit: bigint("credits_per_unit", { mode: "bigint" }).notNull(),
    outputMsPerInputToken: integer("output_ms_per_input_token"),
    estimationPolicy: jsonb("estimation_policy"),

    providerCostMicroUsdPerUnit: bigint("provider_cost_micro_usd_per_unit", {
      mode: "bigint",
    }).notNull(),
    reason: text(),
    createdBy: uuid("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "string" })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.pricingRuleId],
      foreignColumns: [pricingRules.id],
      name: "pricing_rule_ledger_pricing_rule_id_fkey",
    }),
    foreignKey({
      columns: [table.createdBy],
      foreignColumns: [users.id],
      name: "pricing_rule_ledger_created_by_fkey",
    }),
    primaryKey({
      columns: [table.pricingRuleId, table.version],
      name: "pricing_rule_ledger_pkey",
    }),
    check("pricing_rule_ledger_version_check", sql`version > 0`),
    check(
      "pricing_rule_ledger_credits_per_unit_check",
      sql`credits_per_unit > 0`,
    ),
    check(
      "pricing_rule_ledger_output_ms_per_input_token_check",
      sql`output_ms_per_input_token > 0`,
    ),
    check(
      "pricing_rule_ledger_provider_cost_micro_usd_per_unit_check",
      sql`provider_cost_micro_usd_per_unit >= 0`,
    ),
  ],
);

export const providerControls = pgTable("provider_controls", {
  provider: text().primaryKey(),
  enabled: boolean().default(false).notNull(),
  pausedReason: text("paused_reason"),
  pausedAt: timestamp("paused_at", { withTimezone: true, mode: "string" }),
  updatedBy: uuid("updated_by").references(() => users.id),
});
````

### `backend/src/database/client.ts`

Source lines 1–33.

````ts
import pg, { type PoolClient } from "pg";

export function createPool(connectionString: string) {
  return new pg.Pool({
    connectionString,
    max: 4,
    connectionTimeoutMillis: 3_000,
    statement_timeout: 5_000,
  });
}

export async function transaction<T>(
  pool: pg.Pool,
  run: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  let discard = false;
  try {
    await client.query("BEGIN");
    const result = await run(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch {
      discard = true;
    }
    throw error;
  } finally {
    client.release(discard);
  }
}
````

### `backend/drizzle.config.ts`

Source lines 1–8.

````ts
import { defineConfig } from "drizzle-kit";

export default defineConfig({
  dialect: "postgresql",
  schema: "./src/database/schema.ts",
  out: "./drizzle",
  strict: true,
});
````

### `backend/scripts/local-migrate.ts`

Source lines 1–25.

````ts
import { fileURLToPath } from "node:url";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { disposablePool } from "./local-target.js";

const pool = await disposablePool();
try {
  await migrate(drizzle(pool), {
    migrationsFolder: fileURLToPath(new URL("../drizzle/", import.meta.url)),
  });
  await pool.query(`
    GRANT SELECT ON users, organizations, memberships, platform_admins, credit_accounts, jobs, projects, assets TO film_runtime;
    GRANT INSERT ON users, organizations, memberships, credit_accounts, projects TO film_runtime;
    GRANT SELECT, INSERT ON admin_audit TO film_runtime;
    GRANT USAGE ON SEQUENCE admin_audit_id_seq TO film_runtime;
    GRANT SELECT ON pricing_rules, pricing_rule_ledger, credit_reservations, credit_ledger TO film_runtime;
    GRANT INSERT ON jobs TO film_runtime;
    GRANT EXECUTE ON FUNCTION lock_mock_provider(), reserve_job_credits(uuid, uuid),
      record_manual_credit_grant(uuid, uuid, bigint, text, text, uuid) TO film_runtime;
    GRANT UPDATE (is_active) ON users TO film_runtime;
    GRANT UPDATE ON organizations, projects, assets TO film_runtime;
  `);
} finally {
  await pool.end();
}
````

### `local/mark-phase2.sql`

Source lines 1–15.

````sql
\set ON_ERROR_STOP on
CREATE SCHEMA IF NOT EXISTS film_local_control;
CREATE TABLE IF NOT EXISTS film_local_control.disposable (
  name text PRIMARY KEY CHECK (name = 'filmassets1b_database')
);
INSERT INTO film_local_control.disposable VALUES ('filmassets1b_database') ON CONFLICT DO NOTHING;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'film_runtime') THEN
    CREATE ROLE film_runtime LOGIN PASSWORD '<disposable-local-password>';
  END IF;
END;
$$;
GRANT CONNECT ON DATABASE film_local TO film_runtime;
GRANT USAGE ON SCHEMA public TO film_runtime;
````

### `backend/scripts/local-pricing.ts`

Source lines 1–36.

````ts
import { transaction } from "../src/database/client.js";
import { mockPricingPolicy } from "../src/modules/pricing/estimate.js";
import { disposablePool } from "./local-target.js";

const policy = mockPricingPolicy.parse({
  schema_version: 1,
  voices: ["mock-narrator"],
  max_input_bytes: 4_096,
  max_output_ms: 120_000,
  input_credits_per_thousand: "3",
  input_micro_usd_per_thousand: "7",
  fixed_fee_credits: "0",
  fixed_fee_micro_usd: "2",
  reservation_buffer_bps: 2_500,
});
const pool = await disposablePool();
try {
  await transaction(pool, async (db) => {
    await db.query(
      "INSERT INTO provider_controls(provider,enabled) VALUES ('mock',true) ON CONFLICT DO NOTHING",
    );
    const inserted = await db.query<{ id: string }>(
      `INSERT INTO pricing_rules(service,provider,model,billing_unit,enabled)
       VALUES ('tts','mock','mock-tts-v1','PER_OUTPUT_MINUTE',true) ON CONFLICT DO NOTHING RETURNING id`,
    );
    if (inserted.rowCount)
      await db.query(
        `INSERT INTO pricing_rule_ledger(pricing_rule_id,version,credits_per_unit,output_ms_per_input_token,
           provider_cost_micro_usd_per_unit,estimation_policy,reason)
         VALUES ($1,1,60,20,300,$2,'Local mock fixture')`,
        [inserted.rows[0].id, policy],
      );
  });
} finally {
  await pool.end();
}
````

### `backend/scripts/seed.ts`

Source lines 1–1079.

````ts
// =============================================================================
// seed.ts — builds the LOCAL "scenario" database.
//
// WHAT IT DOES
//   1. Verifies the marked disposable local target and requires empty application data.
//   2. Inserts a fixed cast of users, orgs, projects, prices and jobs so that
//      every important situation exists at least once (see SCENARIOS below).
//   3. Checks its own work: wallets are set from the ledger, budgets from the
//      attempts, and open holds must match unfinished jobs. If anything is
//      off, it fails and nothing is saved.
//
// RUN        scripts/local seed-scenarios (requires an empty Phase 1B database)
//
// IDS ARE FIXED so you can use them in curl, tests and psql:
//   users     10000000-0000-4000-8000-00000000000N
//   orgs      20000000-...   projects 30000000-...   pricing rules 40000000-...
//   jobs      50000000-...   attempts 60000000-...   assets        70000000-...
//
// ASSETS come in two types (migration 0002). Type-specific fields are in
// assets.details:
//   audio   a clip. details = { duration_ms, voices? }
//   voice   a designed voice. Its file is the SAMPLE audio.
//           details = { duration_ms, provider_voice_id, name, language_code, gender }
// The designed voice below (VOICE.id) is used by jobs 2 and 7.
//
// TIME-BASED ROWS: a few jobs are "fresh" (deadline 10-30 minutes ahead). They
// go stale as the clock moves; re-run the seed to make them fresh again.
// =============================================================================
import { createHmac } from "node:crypto";
import { drizzle } from "drizzle-orm/node-postgres";
import { sql } from "drizzle-orm";
import { disposablePool } from "./local-target.js";
import * as t from "../src/database/schema.js";

// ----------------------------------------------------------------------------
// Small helpers
// ----------------------------------------------------------------------------
const id = (group: number, n: number) =>
  `${group}0000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const now = Date.now();
const at = (offsetMs: number) => new Date(now + offsetMs).toISOString(); // negative = past
const plus = (iso: string, ms: number) =>
  new Date(Date.parse(iso) + ms).toISOString();
const monthOf = (iso: string) => iso.slice(0, 8) + "01"; // '2026-12-08T..' -> '2026-12-01'
const prevMonthMid = (() => {
  // the 15th of last month, UTC
  const d = new Date(now);
  return new Date(
    Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, 15, 10),
  ).toISOString();
})();

// ----------------------------------------------------------------------------
// THE CAST
// ----------------------------------------------------------------------------
const ISSUER = "http://127.0.0.1:5001";

const U = {
  asha: id(1, 1), // platform admin
  ravi: id(1, 2), // active creator, owns the team
  meena: id(1, 3), // brand-new user with 0 credits; team member
  dev: id(1, 4), // was removed from the team
  kiran: id(1, 5), // suspended user
  raviEmail: id(1, 6), // Ravi's email/password login: SAME email, separate account
};

const O = {
  asha: id(2, 1),
  ravi: id(2, 2),
  meena: id(2, 3),
  dev: id(2, 4),
  kiran: id(2, 5),
  raviEmail: id(2, 6),
  team: id(2, 7), // 'Studio Team'
};

const P = {
  demoReel: id(3, 1), // Ravi personal, in use
  oldPilot: id(3, 2), // Ravi personal, ARCHIVED
  shortFilmA: id(3, 3), // team, in use
  trailer: id(3, 4), // team, in use (an asset was moved here)
};

// The one designed voice in the seed. Its asset id IS the voice id the app uses;
// the provider's own id stays inside assets.details.
const VOICE = {
  id: id(7, 6),
  providerVoiceId: "mock-voice-0001",
  name: "Warm Narrator",
  sampleMs: 6_000,
};

// Who speaks in a TTS job. voice_kind: 'builtin' = a catalog name,
// 'designed' = the id of a voice asset in the same org.
type Speaker = {
  speaker: string;
  voice_id: string;
  voice_kind: "builtin" | "designed";
};
const KORE: Speaker[] = [
  { speaker: "Speaker 1", voice_id: "kore", voice_kind: "builtin" },
];
const NARRATOR: Speaker = {
  speaker: "Narrator",
  voice_id: VOICE.id,
  voice_kind: "designed",
};

// Pricing rules and their versions. cost = what one unit costs US (micro-USD).
type Version = {
  credits: number;
  msPerToken: number | null;
  cost: number;
  reason: string;
};
type Rule = {
  id: string;
  service: string;
  provider: string;
  model: string;
  unit: "PER_OUTPUT_MINUTE" | "PER_ITEM";
  enabled: boolean;
  versions: Version[];
};

const RULES = {
  tts: {
    id: id(4, 1),
    service: "tts",
    provider: "mock",
    model: "mock-tts",
    unit: "PER_OUTPUT_MINUTE",
    enabled: true,
    versions: [
      { credits: 4, msPerToken: 550, cost: 8_000, reason: "Launch price" },
      {
        credits: 5,
        msPerToken: 550,
        cost: 10_000,
        reason: "Price raised to 5 credits/min",
      },
    ],
  },
  sfx: {
    id: id(4, 2),
    service: "sfx",
    provider: "mock",
    model: "mock-sfx",
    unit: "PER_OUTPUT_MINUTE",
    enabled: false,
    versions: [
      { credits: 22, msPerToken: 800, cost: 50_000, reason: "Launch price" },
    ],
  },
  voice: {
    id: id(4, 3),
    service: "voice_design",
    provider: "mock",
    model: "mock-voice",
    unit: "PER_ITEM",
    enabled: false,
    versions: [
      { credits: 12, msPerToken: null, cost: 20_000, reason: "Launch price" },
    ],
  },
  bgm: {
    id: id(4, 4),
    service: "bgm",
    provider: "mock",
    model: "mock-bgm",
    unit: "PER_OUTPUT_MINUTE",
    enabled: false,
    versions: [
      { credits: 22, msPerToken: 800, cost: 50_000, reason: "Launch price" },
    ],
  },
  gemini: {
    id: id(4, 5),
    service: "tts",
    provider: "gemini",
    model: "gemini-tts-pending",
    unit: "PER_OUTPUT_MINUTE",
    enabled: false,
    versions: [
      {
        credits: 5,
        msPerToken: 550,
        cost: 10_000,
        reason: "Placeholder until the provider spike",
      },
    ],
  },
} satisfies Record<string, Rule>;
type RuleKey = keyof typeof RULES;

// ----------------------------------------------------------------------------
// SCENARIOS — every job in the seed.
//   tokens      TTS, SFX, BGM: input tokens of what the user typed.
//               estimate = tokens x the rule's ms-per-token (0.55 s for TTS,
//               0.8 s for SFX and BGM). The user never gives a duration.
//   billedMs    real output length (COMPLETED jobs)
// ----------------------------------------------------------------------------
type Outcome =
  | {
      status: "COMPLETED";
      billedMs?: number;
      tookMs: number;
      asset?: {
        n: number;
        state: "ACTIVE" | "TRASHED" | "DELETED";
        project: string | null;
      };
    }
  | { status: "FAILED"; tookMs: number } // provider rejected, refunded
  | { status: "ACCEPTED"; dispatched: boolean; deadline: string } // waiting for a worker
  | {
      status: "PROCESSING";
      phase: "PREPARED" | "SUBMITTING";
      leaseExpires: string;
      deadline: string;
    }
  | { status: "RECONCILING"; resolutionDeadline: string };

type JobSpec = {
  n: number;
  what: string;
  org: string;
  by: string;
  project: string | null;
  rule: RuleKey;
  version: number;
  tokens?: number;
  speakers?: Speaker[]; // TTS only; default: one built-in voice
  created: string;
  outcome: Outcome;
};

const JOBS: JobSpec[] = [
  // ---- Ravi's personal org: a full history -------------------------------------------------
  {
    n: 1,
    what: "COMPLETED at the OLD price (v1), last month; charged less than held",
    org: O.ravi,
    by: U.ravi,
    project: P.demoReel,
    rule: "tts",
    version: 1,
    tokens: 200,
    created: prevMonthMid,
    outcome: {
      status: "COMPLETED",
      billedMs: 90_000,
      tookMs: 20_000,
      asset: { n: 1, state: "ACTIVE", project: P.demoReel },
    },
  },
  {
    n: 2,
    what: "COMPLETED, audio LONGER than estimated: charge capped at the hold. Dialogue: a built-in voice + the DESIGNED voice",
    org: O.ravi,
    by: U.ravi,
    project: P.demoReel,
    rule: "tts",
    version: 2,
    tokens: 100,
    created: at(-3 * DAY),
    speakers: [
      { speaker: "Maya", voice_id: "kore", voice_kind: "builtin" },
      NARRATOR,
    ],
    outcome: {
      status: "COMPLETED",
      billedMs: 70_000,
      tookMs: 15_000,
      asset: { n: 2, state: "TRASHED", project: P.demoReel },
    },
  },
  {
    n: 3,
    what: "FAILED: provider rejected it, full refund, no cost to us",
    org: O.ravi,
    by: U.ravi,
    project: P.demoReel,
    rule: "tts",
    version: 2,
    tokens: 60,
    created: at(-2 * DAY),
    outcome: { status: "FAILED", tookMs: 4_000 },
  },
  {
    n: 4,
    what: "COMPLETED sound effect; its asset was later DELETED (tombstone row)",
    org: O.ravi,
    by: U.ravi,
    project: P.oldPilot,
    rule: "sfx",
    version: 1,
    tokens: 13,
    created: at(-2 * DAY + HOUR),
    outcome: {
      status: "COMPLETED",
      billedMs: 9_800,
      tookMs: 12_000,
      asset: { n: 3, state: "DELETED", project: P.oldPilot },
    },
  },
  {
    n: 5,
    what: "COMPLETED voice design: flat 12 credits. Its asset is a VOICE (sample audio + provider id), not a clip",
    org: O.ravi,
    by: U.ravi,
    project: null,
    rule: "voice",
    version: 1,
    created: at(-4 * DAY),
    outcome: {
      status: "COMPLETED",
      tookMs: 8_000,
      asset: { n: 6, state: "ACTIVE", project: null },
    },
  },
  {
    n: 6,
    what: "RECONCILING, still inside its 15-minute window (provider timed out)",
    org: O.ravi,
    by: U.ravi,
    project: P.demoReel,
    rule: "tts",
    version: 2,
    tokens: 40,
    created: at(-8 * MIN),
    outcome: { status: "RECONCILING", resolutionDeadline: at(10 * MIN) },
  },
  {
    n: 7,
    what: "ACCEPTED just now and dispatched: this org's only active job . Uses the DESIGNED voice",
    org: O.ravi,
    by: U.ravi,
    project: P.demoReel,
    rule: "tts",
    version: 2,
    tokens: 120,
    created: at(-2 * MIN),
    speakers: [NARRATOR],
    outcome: { status: "ACCEPTED", dispatched: true, deadline: at(28 * MIN) },
  },

  // ---- Studio Team: shared wallet, several members ------------------------------------------
  {
    n: 8,
    what: "COMPLETED by a team MEMBER (Meena) on the team wallet",
    org: O.team,
    by: U.meena,
    project: P.shortFilmA,
    rule: "tts",
    version: 2,
    tokens: 300,
    created: at(-2 * DAY),
    outcome: {
      status: "COMPLETED",
      billedMs: 150_000,
      tookMs: 25_000,
      asset: { n: 4, state: "ACTIVE", project: P.shortFilmA },
    },
  },
  {
    n: 9,
    what: "COMPLETED; asset was MOVED to another project (job says Short Film A, asset says Trailer)",
    org: O.team,
    by: U.ravi,
    project: P.shortFilmA,
    rule: "sfx",
    version: 1,
    tokens: 37,
    created: at(-1 * DAY),
    outcome: {
      status: "COMPLETED",
      billedMs: 30_000,
      tookMs: 18_000,
      asset: { n: 5, state: "ACTIVE", project: P.trailer },
    },
  },
  {
    n: 10,
    what: "RECONCILING and OVERDUE: maintenance should fail and refund it",
    org: O.team,
    by: U.meena,
    project: P.shortFilmA,
    rule: "tts",
    version: 2,
    tokens: 50,
    created: at(-90 * MIN),
    outcome: { status: "RECONCILING", resolutionDeadline: at(-60 * MIN) },
  },
  {
    n: 11,
    what: "PROCESSING, lease EXPIRED during the provider call: must NOT be retried",
    org: O.team,
    by: U.ravi,
    project: P.trailer,
    rule: "tts",
    version: 2,
    tokens: 80,
    created: at(-25 * MIN),
    outcome: {
      status: "PROCESSING",
      phase: "SUBMITTING",
      leaseExpires: at(-20 * MIN),
      deadline: at(5 * MIN),
    },
  },

  // ---- One stuck job in each of three other orgs. An org has one active job
  //      by default; each case sits in its own org so it is easy to find. ----
  {
    n: 12,
    what: "PROCESSING, lease EXPIRED before the provider call: safe to run again",
    org: O.asha,
    by: U.asha,
    project: null,
    rule: "tts",
    version: 2,
    tokens: 20,
    created: at(-10 * MIN),
    outcome: {
      status: "PROCESSING",
      phase: "PREPARED",
      leaseExpires: at(-5 * MIN),
      deadline: at(20 * MIN),
    },
  },
  {
    n: 13,
    what: "ACCEPTED, never dispatched, PAST its dispatch deadline: fail and refund",
    org: O.dev,
    by: U.dev,
    project: null,
    rule: "tts",
    version: 2,
    tokens: 30,
    created: at(-2 * HOUR),
    outcome: { status: "ACCEPTED", dispatched: false, deadline: at(-90 * MIN) },
  },
  {
    n: 14,
    what: "ACCEPTED, never dispatched, still in time: maintenance should re-send it",
    org: O.raviEmail,
    by: U.raviEmail,
    project: null,
    rule: "tts",
    version: 2,
    tokens: 30,
    created: at(-20 * MIN),
    outcome: { status: "ACCEPTED", dispatched: false, deadline: at(10 * MIN) },
  },
];

// ----------------------------------------------------------------------------
// BUILD
// ----------------------------------------------------------------------------
const pool = await disposablePool();
const db = drizzle(pool);
try {
  await db.transaction(async (tx) => {
    // Refuse an occupied database. Reset is a separate operator command.
    await tx.execute(sql`LOCK TABLE organizations IN SHARE ROW EXCLUSIVE MODE`);
    if (
      (
        await tx
          .select({ id: t.organizations.id })
          .from(t.organizations)
          .limit(1)
      ).length
    ) {
      throw new Error("Scenario seed needs an empty disposable database");
    }

    // 1. Organizations, users, memberships, wallets -------------------------------------------
    const people = [
      {
        key: "asha",
        email: "asha@example.com",
        sub: "google_asha",
        userActive: true,
        orgActive: true,
      },
      {
        key: "ravi",
        email: "ravi@example.com",
        sub: "local-owner",
        userActive: true,
        orgActive: true,
      },
      {
        key: "meena",
        email: "meena@example.com",
        sub: "google_meena",
        userActive: true,
        orgActive: true,
      },
      {
        key: "dev",
        email: "dev@example.com",
        sub: "google_dev",
        userActive: true,
        orgActive: true,
      },
      {
        key: "kiran",
        email: "kiran@example.com",
        sub: "google_kiran",
        userActive: false,
        orgActive: false,
      },
      {
        key: "raviEmail",
        email: "ravi@example.com",
        sub: "pwd_ravi",
        userActive: true,
        orgActive: true,
      },
    ] as const;

    for (const p of people) {
      await tx.insert(t.organizations).values({
        id: O[p.key],
        kind: "PERSONAL",
        name: `${p.key} personal`,
        isActive: p.orgActive,
        createdAt: at(-60 * DAY),
      });
      await tx.insert(t.users).values({
        id: U[p.key],
        orgId: O[p.key],
        issuer: ISSUER,
        authSub: p.sub,
        email: p.email,
        isActive: p.userActive,
        createdAt: at(-60 * DAY),
      });
      await tx.insert(t.memberships).values({
        orgId: O[p.key],
        userId: U[p.key],
        role: "OWNER",
        createdAt: at(-60 * DAY),
      });
      await tx
        .insert(t.creditAccounts)
        .values({ orgId: O[p.key], createdAt: at(-60 * DAY) });
    }

    await tx.insert(t.platformAdmins).values({ userId: U.asha }); // granted_by empty = bootstrap

    await tx.insert(t.organizations).values({
      id: O.team,
      kind: "TEAM",
      name: "Studio Team",
      createdAt: at(-30 * DAY),
    });
    await tx
      .insert(t.creditAccounts)
      .values({ orgId: O.team, createdAt: at(-30 * DAY) });
    await tx.insert(t.memberships).values([
      {
        orgId: O.team,
        userId: U.ravi,
        role: "OWNER",
        createdAt: at(-30 * DAY),
      },
      {
        orgId: O.team,
        userId: U.meena,
        role: "MEMBER",
        createdAt: at(-29 * DAY),
      },
      {
        orgId: O.team,
        userId: U.dev,
        role: "MEMBER",
        isActive: false,
        createdAt: at(-29 * DAY),
      }, // access revoked
      {
        orgId: O.team,
        userId: U.kiran,
        role: "MEMBER",
        createdAt: at(-29 * DAY),
      }, // member, but the USER is suspended
    ]);

    // 2. Projects ------------------------------------------------------------------------------
    await tx.insert(t.projects).values([
      {
        id: P.demoReel,
        orgId: O.ravi,
        name: "Demo Reel",
        createdBy: U.ravi,
        createdAt: at(-50 * DAY),
      },
      {
        id: P.oldPilot,
        orgId: O.ravi,
        name: "Old Pilot",
        createdBy: U.ravi,
        createdAt: at(-55 * DAY),
        status: "ARCHIVED",
      },
      {
        id: P.shortFilmA,
        orgId: O.team,
        name: "Short Film A",
        createdBy: U.ravi,
        createdAt: at(-28 * DAY),
        description: "Dialogue and effects for the short.",
      },
      {
        id: P.trailer,
        orgId: O.team,
        name: "Trailer",
        createdBy: U.meena,
        createdAt: at(-20 * DAY),
      },
    ]);

    // 3. Pricing rules and versions ------------------------------------------------------------
    for (const r of Object.values(RULES) as Rule[]) {
      await tx.insert(t.pricingRules).values({
        id: r.id,
        service: r.service,
        provider: r.provider,
        model: r.model,
        billingUnit: r.unit,
        enabled: r.enabled,
        createdBy: U.asha,
        createdAt: at(-60 * DAY),
      });
      for (const [i, v] of r.versions.entries()) {
        await tx.insert(t.pricingRuleLedger).values({
          pricingRuleId: r.id,
          version: i + 1,
          creditsPerUnit: BigInt(v.credits),
          outputMsPerInputToken: v.msPerToken,
          providerCostMicroUsdPerUnit: BigInt(v.cost),
          reason: v.reason,
          createdBy: U.asha,
          createdAt: i === 0 ? at(-60 * DAY) : at(-10 * DAY), // v2 arrived 10 days ago
        });
      }
    }

    // 4. Monthly budgets ($5 each). Totals are filled in at the end from the attempts. --------
    const months = new Set<string>([monthOf(at(0)), monthOf(prevMonthMid)]);
    for (const j of JOBS) months.add(monthOf(j.created));
    for (const month of months)
      await tx
        .insert(t.platformBudgets)
        .values({ month, limitMicroUsd: 5_000_000n });

    // 5. Ledger helper -------------------------------------------------------------------------
    type Entry = typeof t.creditLedger.$inferInsert;
    const ledger = (e: Entry) => tx.insert(t.creditLedger).values(e);

    const grant = async (org: string, amount: number, when: string) => {
      await ledger({
        orgId: org,
        kind: "GRANT",
        availableDelta: BigInt(amount),
        reservedDelta: 0n,
        operationKey: `grant:seed-${org.slice(-2)}`,
        actorType: "ADMIN",
        actorUserId: U.asha,
        reasonCode: "BETA_GRANT",
        createdAt: when,
      });
      await tx.insert(t.adminAudit).values({
        actorUserId: U.asha,
        action: "CREDIT_GRANT",
        targetType: "organization",
        targetId: org,
        reason: "Beta credits",
        details: { amount: String(amount) },
        createdAt: when,
      });
    };

    // 6. Grants (Meena gets none: the "0 credits" case) ---------------------------------------
    await grant(O.ravi, 100, at(-45 * DAY));
    await grant(O.team, 200, at(-27 * DAY));
    await grant(O.asha, 50, at(-40 * DAY));
    await grant(O.dev, 20, at(-40 * DAY));
    await grant(O.kiran, 30, at(-40 * DAY)); // has credits, but the org is suspended
    await grant(O.raviEmail, 10, at(-40 * DAY));

    // 7. Jobs, attempts, ledger rows, assets ---------------------------------------------------
    for (const j of JOBS) {
      const rule: Rule = RULES[j.rule];
      const price = rule.versions[j.version - 1]!;
      const perMinute = rule.unit === "PER_OUTPUT_MINUTE";
      const o = j.outcome;
      const jobId = id(5, j.n);
      const attemptId = id(6, j.n);
      const isVoice = rule.service === "voice_design";
      const speakers = j.speakers ?? KORE;

      // Credit maths (the same formulas the app will use)
      const estMs = perMinute ? j.tokens! * price.msPerToken! : undefined; // per-item services have no length
      const reserved = perMinute
        ? Math.ceil((estMs! * price.credits) / MIN)
        : price.credits;
      const billedMs = o.status === "COMPLETED" ? o.billedMs : undefined;
      const charged =
        o.status !== "COMPLETED"
          ? null
          : perMinute
            ? Math.min(reserved, Math.ceil((billedMs! * price.credits) / MIN))
            : price.credits;

      // Our cost (micro-USD)
      const costOf = (ms: number | undefined) =>
        perMinute ? Math.round((ms! * price.cost) / MIN) : price.cost;
      const estCost = costOf(estMs);

      const billing: Record<string, number> = {};
      if (j.tokens !== undefined) billing.input_tokens = j.tokens;
      if (estMs !== undefined) billing.estimated_output_ms = estMs;
      if (billedMs !== undefined) billing.billed_output_ms = billedMs;

      const finished =
        o.status === "COMPLETED" || o.status === "FAILED"
          ? plus(j.created, o.tookMs)
          : null;
      const deadline = "deadline" in o ? o.deadline : plus(j.created, 30 * MIN);

      await tx.insert(t.jobs).values({
        id: jobId,
        orgId: j.org,
        projectId: j.project,
        requestedBy: j.by,
        service: rule.service,
        // TTS input is the API contract's shape: who speaks, then the lines.
        normalizedInput:
          o.status === "COMPLETED" && o.asset?.state === "DELETED"
            ? null
            : rule.service === "tts"
              ? {
                  speakers: speakers.map((v) => ({
                    name: v.speaker,
                    voice_id: v.voice_id,
                    voice_kind: v.voice_kind,
                  })),
                  turns: speakers.map((v) => ({
                    speaker: v.speaker,
                    text: `Seed line for job ${j.n}.`,
                  })),
                }
              : rule.service === "voice_design"
                ? {
                    name: VOICE.name,
                    description: "Warm, calm narrator",
                    language_code: "en-US",
                    gender: "female",
                  }
                : { prompt: "Door slams shut" }, // SFX and BGM: a description only
        requestDigest: createHmac("sha256", "local-fixture-key")
          .update(JSON.stringify(j))
          .digest("hex"),
        digestKeyVersion: 1,
        idempotencyKey: `seed-key-${j.n}`,
        pricingRuleId: rule.id,
        pricingVersion: j.version,
        reservedCredits: BigInt(reserved),
        chargedCredits: charged === null ? null : BigInt(charged),
        maxAuthorizedCredits: BigInt(reserved),
        billingDetails: billing,
        status: o.status,
        executionToken: o.status === "PROCESSING" ? id(9, j.n) : null,
        leaseExpiresAt: o.status === "PROCESSING" ? o.leaseExpires : null,
        lastDispatchAt:
          o.status === "ACCEPTED" && !o.dispatched ? null : j.created,
        dispatchDeadline: deadline,
        resolutionDeadline:
          o.status === "RECONCILING" ? o.resolutionDeadline : null,
        safeErrorCode: o.status === "FAILED" ? "GENERATION_FAILED" : null,
        internalErrorCode:
          o.status === "FAILED"
            ? "PROVIDER_REJECTED"
            : o.status === "RECONCILING"
              ? "PROVIDER_TIMEOUT"
              : null,
        createdAt: j.created,
        finishedAt: finished,
      });

      // Credits are held the moment the job is accepted.
      await ledger({
        orgId: j.org,
        jobId,
        kind: "RESERVE",
        availableDelta: -BigInt(reserved),
        reservedDelta: BigInt(reserved),
        operationKey: `reserve:${jobId}`,
        actorType: "USER",
        actorUserId: j.by,
        createdAt: j.created,
      });

      // ACCEPTED jobs have no attempt yet. Everything else has exactly one.
      if (o.status !== "ACCEPTED") {
        const prepared = o.status === "PROCESSING" && o.phase === "PREPARED";
        const s3 = `org/${j.org}/jobs/${jobId}/attempts/${attemptId}`;
        const hasFile = o.status === "COMPLETED"; // a clip, or a voice's sample
        const file = isVoice ? "sample.wav" : "original.wav";

        await tx.insert(t.jobAttempts).values({
          id: attemptId,
          jobId,
          phase:
            o.status === "COMPLETED"
              ? "SUCCEEDED"
              : o.status === "FAILED"
                ? "REJECTED"
                : o.status === "RECONCILING"
                  ? "UNKNOWN"
                  : o.phase,
          providerRequestId: prepared ? null : `mock-req-${j.n}`,
          resultS3Key: hasFile ? `${s3}/${file}` : null,
          manifestS3Key: hasFile ? `${s3}/manifest.json` : null,
          usage:
            o.status === "COMPLETED"
              ? { input_tokens: j.tokens ?? 0, output_ms: billedMs ?? 0 }
              : null,
          estimatedCostMicroUsd: BigInt(estCost),
          actualCostMicroUsd:
            o.status === "COMPLETED"
              ? BigInt(costOf(billedMs))
              : o.status === "FAILED"
                ? 0n
                : null,
          costStatus:
            o.status === "COMPLETED"
              ? "CONFIRMED"
              : o.status === "FAILED"
                ? "NOT_BILLABLE"
                : o.status === "RECONCILING"
                  ? "UNKNOWN"
                  : prepared
                    ? "NONE"
                    : "EXPOSED",
          budgetMonth: prepared ? null : monthOf(j.created),
          exposureMicroUsd:
            o.status === "RECONCILING" ||
            (o.status === "PROCESSING" && !prepared)
              ? BigInt(estCost)
              : 0n,
          failureCode:
            o.status === "FAILED"
              ? "PROVIDER_REJECTED"
              : o.status === "RECONCILING"
                ? "PROVIDER_TIMEOUT"
                : null,
          submittedAt: prepared ? null : plus(j.created, 3_000),
          finishedAt: finished,
          createdAt: plus(j.created, 2_000),
        });
        await tx.execute(
          sql`UPDATE jobs SET current_attempt_id = ${attemptId} WHERE id = ${jobId}`,
        );
      }

      await tx.insert(t.creditReservations).values({
        jobId,
        orgId: j.org,
        authorizedAmount: BigInt(reserved),
        settledAmount: o.status === "COMPLETED" ? BigInt(charged!) : null,
        status:
          o.status === "COMPLETED"
            ? "SETTLED"
            : o.status === "FAILED"
              ? "RELEASED"
              : "RESERVED",
      });

      // Finished jobs resolve their hold exactly once.
      if (o.status === "COMPLETED") {
        await ledger({
          orgId: j.org,
          jobId,
          kind: "SETTLE",
          availableDelta: BigInt(reserved - charged!),
          reservedDelta: -BigInt(reserved),
          operationKey: `settle:${jobId}`,
          actorType: "SYSTEM",
          createdAt: finished!,
        });
      } else if (o.status === "FAILED") {
        await ledger({
          orgId: j.org,
          jobId,
          kind: "RELEASE",
          availableDelta: BigInt(reserved),
          reservedDelta: -BigInt(reserved),
          operationKey: `release:${jobId}`,
          actorType: "SYSTEM",
          createdAt: finished!,
        });
      }

      // The asset, for jobs that produced one. Universal fields are columns;
      // what only this type has goes into details.
      if (o.status === "COMPLETED" && o.asset) {
        const a = o.asset;
        const lengthMs = isVoice ? VOICE.sampleMs : billedMs!;
        const details = isVoice
          ? {
              duration_ms: lengthMs,
              provider_voice_id: VOICE.providerVoiceId,
              name: VOICE.name,
              language_code: "en-US",
              gender: "female",
            }
          : rule.service === "tts"
            ? { duration_ms: lengthMs, voices: speakers }
            : { duration_ms: lengthMs };
        await tx.insert(t.assets).values({
          id: id(7, a.n),
          orgId: j.org,
          jobId,
          attemptId,
          projectId: a.project,
          mediaType: isVoice ? "voice" : "audio",
          s3Key:
            a.state === "DELETED"
              ? null
              : `org/${j.org}/jobs/${jobId}/attempts/${attemptId}/${isVoice ? "sample.wav" : "original.wav"}`,
          mimeType: a.state === "DELETED" ? null : "audio/wav",
          title: a.state === "DELETED" ? null : `Fixture ${a.n}`,
          bytes:
            a.state === "DELETED" ? null : BigInt(Math.round(lengthMs * 48)),
          checksumSha256: a.state === "DELETED" ? null : `seed-checksum-${a.n}`,
          details: a.state === "DELETED" ? {} : details,
          deletionStatus: a.state,
          deletionRequestedAt: a.state === "ACTIVE" ? null : at(-3 * HOUR),
          purgeAfter: a.state === "ACTIVE" ? null : at(15 * DAY - 3 * HOUR),
          deletedAt: a.state === "DELETED" ? at(-3 * HOUR + MIN) : null,
          createdAt: finished!,
        });
      }
    }

    // 8. One admin correction, and the audit trail for the other admin actions ---------------
    await ledger({
      orgId: O.ravi,
      kind: "ADJUST",
      availableDelta: 5n,
      reservedDelta: 0n,
      operationKey: "adjust:seed-ravi-1",
      actorType: "ADMIN",
      actorUserId: U.asha,
      reasonCode: "BILLING_CORRECTION",
      createdAt: at(-12 * HOUR),
    });
    await tx.insert(t.adminAudit).values([
      {
        actorUserId: U.asha,
        action: "CREDIT_ADJUST",
        targetType: "organization",
        targetId: O.ravi,
        reason: "Goodwill credit after a failed generation",
        details: { amount: "5" },
        createdAt: at(-12 * HOUR),
      },
      {
        actorUserId: U.asha,
        action: "PRICE_VERSION_ADD",
        targetType: "pricing_rule",
        targetId: RULES.tts.id,
        reason: "Raised TTS from 4 to 5 credits/min",
        details: { version: 2 },
        createdAt: at(-10 * DAY),
      },
      {
        actorUserId: U.asha,
        action: "USER_SUSPEND",
        targetType: "user",
        targetId: U.kiran,
        reason: "Abuse report",
        details: {},
        createdAt: at(-5 * DAY),
      },
      {
        actorUserId: U.asha,
        action: "ORG_SUSPEND",
        targetType: "organization",
        targetId: O.kiran,
        reason: "Abuse report",
        details: {},
        createdAt: at(-5 * DAY),
      },
      {
        actorUserId: U.asha,
        action: "MEMBERSHIP_REVOKE",
        targetType: "organization",
        targetId: O.team,
        reason: "Dev left the team",
        details: { user_id: U.dev },
        createdAt: at(-7 * DAY),
      },
    ]);

    // 9. Set wallets and budgets FROM the detail rows, so they can never disagree -------------
    await tx.execute(sql`
    UPDATE credit_accounts a
    SET available = s.available, reserved = s.reserved
    FROM (SELECT org_id, SUM(available_delta) AS available, SUM(reserved_delta) AS reserved
          FROM credit_ledger GROUP BY org_id) s
    WHERE a.org_id = s.org_id`);
    await tx.execute(sql`
    UPDATE platform_budgets b
    SET committed_micro_usd = s.committed, reserved_micro_usd = s.reserved
    FROM (SELECT budget_month,
                 COALESCE(SUM(actual_cost_micro_usd) FILTER (WHERE cost_status = 'CONFIRMED'), 0) AS committed,
                 COALESCE(SUM(exposure_micro_usd)    FILTER (WHERE cost_status IN ('EXPOSED', 'UNKNOWN')), 0) AS reserved
          FROM job_attempts WHERE budget_month IS NOT NULL GROUP BY budget_month) s
    WHERE b.month = s.budget_month`);

    // 10. Self-check: every hold that is still open must belong to an unfinished job ----------
    const bad = await tx.execute(sql`
    SELECT a.org_id FROM credit_accounts a
    WHERE a.reserved <> (SELECT COALESCE(SUM(reserved_credits), 0) FROM jobs j
                         WHERE j.org_id = a.org_id AND j.status IN ('ACCEPTED', 'PROCESSING', 'RECONCILING'))`);
    if (bad.rows.length > 0)
      throw new Error(
        `Seed is inconsistent for orgs: ${JSON.stringify(bad.rows)}`,
      );

    // 11. Self-check: a 'designed' voice used by a job must be a voice asset of the SAME org.
    //     The database cannot enforce this (the id is inside JSON), so the seed proves it.
    const strays = await tx.execute(sql`
    SELECT j.id FROM jobs j, jsonb_array_elements(j.normalized_input->'speakers') s
    WHERE j.service = 'tts' AND s->>'voice_kind' = 'designed'
      AND NOT EXISTS (SELECT 1 FROM assets v
                      WHERE v.id::text = s->>'voice_id' AND v.org_id = j.org_id AND v.media_type = 'voice')`);
    if (strays.rows.length > 0)
      throw new Error(
        `Jobs use a voice their org does not own: ${JSON.stringify(strays.rows)}`,
      );
  });

  // ----------------------------------------------------------------------------
  // REPORT
  // ----------------------------------------------------------------------------
  const wallets = await db.execute(sql`
  SELECT o.name, o.kind, o.is_active AS active, a.available, a.reserved
  FROM organizations o JOIN credit_accounts a ON a.org_id = o.id ORDER BY o.id`);
  const jobsByStatus = await db.execute(
    sql`SELECT status, count(*)::int AS jobs FROM jobs GROUP BY status ORDER BY status`,
  );
  const budgets = await db.execute(
    sql`SELECT month::text, limit_micro_usd, committed_micro_usd, reserved_micro_usd FROM platform_budgets ORDER BY month`,
  );

  console.log("\nWallets");
  console.table(wallets.rows);
  console.log("Jobs by status");
  console.table(jobsByStatus.rows);
  console.log("Budgets (micro-USD)");
  console.table(budgets.rows);
  const assetsByType = await db.execute(
    sql`SELECT media_type, deletion_status, count(*)::int AS assets FROM assets GROUP BY 1, 2 ORDER BY 1, 2`,
  );
  console.log("Assets by type");
  console.table(assetsByType.rows);
  console.log("Seed complete.\n");
} finally {
  await pool.end();
}
````
