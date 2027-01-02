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
    /** Publishable key without an Origin. Says who calls, not that it's true. */
    isMobileApp: boolean;
    tenantTransportMeta: TenantTransportFields;
    transportContext: TransportContextValue;
    requestId: string;
    /** Fewest tokens left in the rate-limit buckets charged so far. */
    rateLimitRemaining?: number;
    userId: string;
    /** The session that asks: a user's, or a customer's dashboard session. */
    sessionId: string;
  }
}
