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
    tenantTransportMeta: TenantTransportFields;
    transportContext: TransportContextValue;
    requestId: string;
    userId: string;
  }
}
