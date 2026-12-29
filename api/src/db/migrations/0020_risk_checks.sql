CREATE TABLE "risk_checks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"device_hash" text NOT NULL,
	"ip_address" text NOT NULL,
	"user_agent" text,
	"geo_lat" text,
	"geo_lng" text,
	"score" real,
	"status" text NOT NULL,
	"signals" text[] NOT NULL,
	"missing" text[] NOT NULL,
	"history" text NOT NULL,
	"features" jsonb,
	"model_version" text,
	"outcome" text,
	"outcome_at" timestamp,
	"learned" boolean DEFAULT false NOT NULL,
	"idempotency_key" text,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "tenant_usage" ADD COLUMN "risk_checks" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "risk_checks" ADD CONSTRAINT "risk_checks_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "risk_checks_tenant_created_idx" ON "risk_checks" USING btree ("tenant_id","created_at");--> statement-breakpoint
CREATE INDEX "risk_checks_history_idx" ON "risk_checks" USING btree ("tenant_id","user_id","created_at") WHERE "risk_checks"."learned";--> statement-breakpoint
CREATE INDEX "risk_checks_user_idx" ON "risk_checks" USING btree ("tenant_id","user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "risk_checks_idempotency_idx" ON "risk_checks" USING btree ("tenant_id","idempotency_key");--> statement-breakpoint
ALTER TABLE "risk_checks" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "risk_checks"
  USING (tenant_id = NULLIF(current_setting('app.current_tenant', true), '')::uuid);--> statement-breakpoint
ALTER TABLE "risk_checks" FORCE ROW LEVEL SECURITY;
