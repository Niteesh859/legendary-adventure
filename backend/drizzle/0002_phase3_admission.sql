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