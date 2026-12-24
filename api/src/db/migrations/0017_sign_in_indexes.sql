CREATE INDEX "tenant_sessions_tenant_idx" ON "tenant_sessions" USING btree ("tenant_id");--> statement-breakpoint
CREATE INDEX "sessions_user_idx" ON "sessions" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "risk_logs_tenant_created_idx" ON "risk_logs" USING btree ("tenant_id","created_at");--> statement-breakpoint
CREATE INDEX "risk_logs_user_created_idx" ON "risk_logs" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "device_fingerprints_user_hash_idx" ON "device_fingerprints" USING btree ("user_id","fingerprint_hash");