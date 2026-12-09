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