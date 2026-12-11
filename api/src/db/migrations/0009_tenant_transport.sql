ALTER TABLE "tenants" ALTER COLUMN "settings" SET DEFAULT '{"riskThreshold":0.7,"failOpen":true,"tokenTransport":"body"}'::jsonb;--> statement-breakpoint
ALTER TABLE "tenants" ADD COLUMN "custom_domain" text;--> statement-breakpoint
ALTER TABLE "tenants" ADD COLUMN "domain_status" text DEFAULT 'none' NOT NULL;--> statement-breakpoint
ALTER TABLE "tenants" ADD COLUMN "domain_verification_token" text;--> statement-breakpoint
ALTER TABLE "tenants" ADD COLUMN "domain_verified_at" timestamp;--> statement-breakpoint
ALTER TABLE "tenants" ADD COLUMN "domain_checked_at" timestamp;--> statement-breakpoint
ALTER TABLE "tenants" ADD COLUMN "transport_version" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "tenants" ADD CONSTRAINT "tenants_custom_domain_unique" UNIQUE("custom_domain");--> statement-breakpoint
ALTER TABLE "tenants" ADD CONSTRAINT "tenants_custom_domain_check" CHECK ("custom_domain" <> '' AND "custom_domain" = lower("custom_domain"));--> statement-breakpoint
ALTER TABLE "tenants" ADD CONSTRAINT "tenants_domain_status_check" CHECK ("domain_status" IN ('none', 'pending', 'verified', 'active', 'degraded'));