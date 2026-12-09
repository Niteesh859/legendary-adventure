CREATE TABLE "storage_inventory" (
	"id" text PRIMARY KEY NOT NULL,
	"revision" uuid DEFAULT gen_random_uuid() NOT NULL,
	"state" jsonb DEFAULT '{}'::jsonb NOT NULL,
	CONSTRAINT "storage_inventory_singleton_ck" CHECK (id = 'workspace')
);
