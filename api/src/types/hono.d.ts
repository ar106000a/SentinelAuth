import "hono";
import type { TenantSettingsJson } from "../db/schema/tenants";
import type {
  TenantTransportFields,
  TransportContextValue,
} from "../lib/transport";

declare module "hono" {
  interface ContextVariableMap {
    tenantId: string;
    tenantName: string;
    tenantSettings: TenantSettingsJson;
    tenantTransportMeta: TenantTransportFields;
    transportContext: TransportContextValue;
    requestId: string;
    userId: string;
  }
}
