import "hono";
import type { TenantSettingsJson } from "../db/schema/tenants";
import type { ApiKeyType } from "../lib/api-keys";
import type {
  TenantTransportFields,
  TransportContextValue,
} from "../lib/transport";

declare module "hono" {
  interface ContextVariableMap {
    tenantId: string;
    tenantName: string;
    tenantSettings: TenantSettingsJson;
    apiKeyType: ApiKeyType;
    /** The caller proved to be the tenant's own server (secret key). */
    isTenantServer: boolean;
    tenantTransportMeta: TenantTransportFields;
    transportContext: TransportContextValue;
    requestId: string;
    /** Fewest tokens left in the rate-limit buckets charged so far. */
    rateLimitRemaining?: number;
    userId: string;
  }
}
