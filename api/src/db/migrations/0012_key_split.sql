-- Publishable/secret key split. Existing tenants get a publishable key, and
-- their current (pre-split) key keeps working from browsers for 30 days so
-- they can switch their apps over; see tenant-context.ts.
ALTER TABLE "tenants" ADD COLUMN "publishable_key" text;--> statement-breakpoint
UPDATE "tenants" SET "publishable_key" = 'pk_' || replace(gen_random_uuid()::text, '-', '') || left(replace(gen_random_uuid()::text, '-', ''), 16) WHERE "publishable_key" IS NULL;--> statement-breakpoint
ALTER TABLE "tenants" ALTER COLUMN "publishable_key" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "tenants" ADD COLUMN "previous_secret_key_hash" text;--> statement-breakpoint
ALTER TABLE "tenants" ADD COLUMN "previous_secret_key_expires_at" timestamp;--> statement-breakpoint
ALTER TABLE "tenants" ADD COLUMN "previous_publishable_key" text;--> statement-breakpoint
ALTER TABLE "tenants" ADD COLUMN "previous_publishable_key_expires_at" timestamp;--> statement-breakpoint
ALTER TABLE "tenants" ADD COLUMN "legacy_keys_until" timestamp;--> statement-breakpoint
ALTER TABLE "tenants" ADD COLUMN "legacy_browser_use_at" timestamp;--> statement-breakpoint
CREATE INDEX "tenants_previous_secret_key_hash_idx" ON "tenants" USING btree ("previous_secret_key_hash");--> statement-breakpoint
CREATE INDEX "tenants_previous_publishable_key_idx" ON "tenants" USING btree ("previous_publishable_key");--> statement-breakpoint
ALTER TABLE "tenants" ADD CONSTRAINT "tenants_publishable_key_unique" UNIQUE("publishable_key");--> statement-breakpoint
UPDATE "tenants" SET "legacy_keys_until" = NOW() + INTERVAL '30 days';
