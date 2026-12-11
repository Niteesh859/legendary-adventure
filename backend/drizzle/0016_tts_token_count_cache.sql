CREATE TABLE "tts_token_counts" (
	"org_id" uuid NOT NULL,
	"digest" text NOT NULL,
	"tokens" integer NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "tts_token_counts_org_id_digest_pk" PRIMARY KEY("org_id","digest"),
	CONSTRAINT "tts_token_counts_digest_check" CHECK (digest ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "tts_token_counts_tokens_check" CHECK (tokens BETWEEN 1 AND 8192)
);
--> statement-breakpoint
CREATE TABLE "tts_token_rate_limits" (
	"org_id" uuid PRIMARY KEY NOT NULL,
	"window_start" timestamp with time zone NOT NULL,
	"requests" integer NOT NULL,
	CONSTRAINT "tts_token_rate_limits_requests_check" CHECK (requests > 0)
);
--> statement-breakpoint
ALTER TABLE "tts_token_counts" ADD CONSTRAINT "tts_token_counts_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tts_token_rate_limits" ADD CONSTRAINT "tts_token_rate_limits_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "tts_token_counts_expiry_idx" ON "tts_token_counts" USING btree ("expires_at");