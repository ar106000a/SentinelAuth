ALTER TABLE "tenants" ADD COLUMN "custom_active_users" integer;--> statement-breakpoint
ALTER TABLE "tenants" ADD COLUMN "custom_emails" integer;--> statement-breakpoint
ALTER TABLE "tenants" ADD COLUMN "extra_emails_cap_usd" integer;--> statement-breakpoint
ALTER TABLE "tenant_usage" ADD COLUMN "extra_emails" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "tenant_usage" ADD COLUMN "extra_emails_charged" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "tenant_usage" ADD COLUMN "extra_charge_tried_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "tenant_usage" ADD COLUMN "extra_warned" integer DEFAULT 0 NOT NULL;