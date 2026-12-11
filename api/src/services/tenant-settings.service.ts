import { eq, sql } from "drizzle-orm";
import { adminDb } from "../db/index";
import { tenants, type TokenTransportChoice } from "../db/schema";
import { NotFoundError, ValidationError, ConflictError } from "../utils/error";
import { cookieCapable, shouldBumpTransportVersion } from "../lib/transport";

export interface TenantSettings {
  riskThreshold: number;
  failOpen: boolean;
  allowedOrigins?: string[];
  tokenTransport?: TokenTransportChoice;
}

export async function getTenantSettings(
  tenantId: string
): Promise<TenantSettings> {
  const [tenant] = await adminDb
    .select({ settings: tenants.settings })
    .from(tenants)
    .where(eq(tenants.id, tenantId))
    .limit(1);

  if (!tenant) {
    throw new NotFoundError("Tenant");
  }

  return tenant.settings as TenantSettings;
}

export async function updateTenantSettings(
  tenantId: string,
  updates: Partial<TenantSettings>
): Promise<TenantSettings> {
  return adminDb.transaction(async (tx) => {
    const [tenant] = await tx
      .select({
        settings: tenants.settings,
        customDomain: tenants.customDomain,
        domainStatus: tenants.domainStatus,
      })
      .from(tenants)
      .where(eq(tenants.id, tenantId))
      .limit(1)
      .for("update");

    if (!tenant) {
      throw new NotFoundError("Tenant");
    }

    const current = tenant.settings as TenantSettings;
    const currentChoice: TokenTransportChoice = current.tokenTransport ?? "body";

    if (
      updates.tokenTransport === "cookie" &&
      currentChoice !== "cookie" &&
      !cookieCapable({
        domainStatus: tenant.domainStatus,
        customDomain: tenant.customDomain,
      })
    ) {
      throw new ConflictError(
        "Custom domain must be active before enabling cookie token transport",
        "DOMAIN_NOT_ACTIVE"
      );
    }

    const nextChoice: TokenTransportChoice =
      updates.tokenTransport ?? currentChoice;

    const merged: TenantSettings = {
      riskThreshold: updates.riskThreshold ?? current.riskThreshold,
      failOpen: updates.failOpen ?? current.failOpen,
      allowedOrigins: updates.allowedOrigins ?? current.allowedOrigins ?? [],
      tokenTransport: nextChoice,
    };

    if (merged.riskThreshold < 0 || merged.riskThreshold > 1) {
      throw new ValidationError("Risk Threshold must be between 0.0 and 1.0.");
    }

    const bumpVersion = shouldBumpTransportVersion(
      {
        tokenTransport: current.tokenTransport,
        customDomain: tenant.customDomain,
        domainStatus: tenant.domainStatus,
      },
      {
        tokenTransport: nextChoice,
        customDomain: tenant.customDomain,
        domainStatus: tenant.domainStatus,
      }
    );

    const [updated] = await tx
      .update(tenants)
      .set({
        settings: merged,
        ...(bumpVersion
          ? { transportVersion: sql`${tenants.transportVersion} + 1` }
          : {}),
        updatedAt: new Date(),
      })
      .where(eq(tenants.id, tenantId))
      .returning({ settings: tenants.settings });

    return updated.settings as TenantSettings;
  });
}
