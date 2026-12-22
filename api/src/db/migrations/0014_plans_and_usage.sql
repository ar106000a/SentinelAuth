CREATE TABLE "tenant_usage" (
	"tenant_id" uuid NOT NULL,
	"month" text NOT NULL,
	"emails" integer DEFAULT 0 NOT NULL,
	"active_users" integer DEFAULT 0 NOT NULL,
	"emails_warned" integer DEFAULT 0 NOT NULL,
	"users_warned" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "tenant_usage_tenant_id_month_pk" PRIMARY KEY("tenant_id","month")
);
--> statement-breakpoint
CREATE TABLE "usage_active_users" (
	"tenant_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"month" text NOT NULL,
	CONSTRAINT "usage_active_users_tenant_id_month_user_id_pk" PRIMARY KEY("tenant_id","month","user_id")
);
--> statement-breakpoint
ALTER TABLE "tenants" ADD COLUMN "plan" text DEFAULT 'free' NOT NULL;--> statement-breakpoint
ALTER TABLE "tenants" ADD COLUMN "plan_source" text;--> statement-breakpoint
ALTER TABLE "tenants" ADD COLUMN "founding" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "tenants" ADD COLUMN "founding_discount_used_at" timestamp;--> statement-breakpoint
ALTER TABLE "tenants" ADD COLUMN "limits_start_at" timestamp;--> statement-breakpoint
ALTER TABLE "tenants" ADD COLUMN "paddle_customer_id" text;--> statement-breakpoint
ALTER TABLE "tenants" ADD COLUMN "paddle_subscription_id" text;--> statement-breakpoint
ALTER TABLE "tenants" ADD COLUMN "paddle_status" text;--> statement-breakpoint
ALTER TABLE "tenants" ADD COLUMN "paddle_event_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "tenants" ADD COLUMN "plan_renews_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "tenants" ADD COLUMN "plan_ends_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "tenant_usage" ADD CONSTRAINT "tenant_usage_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "usage_active_users" ADD CONSTRAINT "usage_active_users_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "usage_active_users" ADD CONSTRAINT "usage_active_users_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "usage_active_users_user_id_idx" ON "usage_active_users" USING btree ("user_id");--> statement-breakpoint
ALTER TABLE "tenants" ADD CONSTRAINT "tenants_paddle_subscription_id_unique" UNIQUE("paddle_subscription_id");--> statement-breakpoint
ALTER TABLE "tenant_usage" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "tenant_usage"
  USING (tenant_id = NULLIF(current_setting('app.current_tenant', true), '')::uuid);--> statement-breakpoint
ALTER TABLE "tenant_usage" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "usage_active_users" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "usage_active_users"
  USING (tenant_id = NULLIF(current_setting('app.current_tenant', true), '')::uuid);--> statement-breakpoint
ALTER TABLE "usage_active_users" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
-- Apps that already exist take the first founding places, oldest first.
UPDATE "tenants" SET "founding" = true WHERE "id" IN (
  SELECT "id" FROM "tenants" WHERE "is_verified" ORDER BY "created_at" LIMIT 50
);
