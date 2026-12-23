ALTER TABLE "tenants" ADD COLUMN "bot_check_enabled" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "tenants" ADD COLUMN "turnstile_site_key" text;--> statement-breakpoint
ALTER TABLE "tenants" ADD COLUMN "turnstile_secret_encrypted" text;