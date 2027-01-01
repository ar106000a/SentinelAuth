import { eq, sql } from "drizzle-orm";
import { adminDb } from "../db/index";
import {
  riskLogs,
  tenants,
  type DomainStatus,
  type TokenTransportChoice,
} from "../db/schema";
import { NotFoundError, ValidationError, ConflictError } from "../utils/error";
import {
  cookieCapable,
  effectiveMode,
  isSameSiteOrigin,
  shouldBumpTransportVersion,
} from "../lib/transport";
import { requirePro } from "./billing.service";

export interface OriginWarning {
  origin: string;
  sameSite: boolean;
  message: string;
}

export interface TenantSettings {
  riskThreshold: number;
  failOpen: boolean;
  allowedOrigins?: string[];
  mobileApps?: string[];
  tokenTransport?: TokenTransportChoice;
}

export interface TenantSettingsResponse extends TenantSettings {
  allowedOrigins: string[];
  mobileApps: string[];
  tokenTransport: TokenTransportChoice;
  effectiveMode: TokenTransportChoice;
  customDomain: string | null;
  domainStatus: DomainStatus;
  transportVersion: number;
  originWarnings: OriginWarning[];
}

function buildOriginWarnings(
  allowedOrigins: string[],
  customDomain: string | null
): OriginWarning[] {
  if (!customDomain) return [];
  return allowedOrigins.map((origin) => {
    const sameSite = isSameSiteOrigin(origin, customDomain);
    return {
      origin,
      sameSite,
      message: sameSite
        ? `Same-site with ${customDomain}`
        : `${origin} is cross-site with ${customDomain}; cookie transport will not activate for this origin`,
    };
  });
}

export async function getTenantSettings(
  tenantId: string
): Promise<TenantSettingsResponse> {
  const [tenant] = await adminDb
    .select({
      settings: tenants.settings,
      customDomain: tenants.customDomain,
      domainStatus: tenants.domainStatus,
      transportVersion: tenants.transportVersion,
    })
    .from(tenants)
    .where(eq(tenants.id, tenantId))
    .limit(1);

  if (!tenant) {
    throw new NotFoundError("Tenant");
  }

  const s = tenant.settings as TenantSettings;
  const allowedOrigins = s.allowedOrigins ?? [];
  const tokenTransport = s.tokenTransport ?? "body";

  return {
    riskThreshold: s.riskThreshold,
    failOpen: s.failOpen,
    allowedOrigins,
    mobileApps: s.mobileApps ?? [],
    tokenTransport,
    effectiveMode: effectiveMode({
      customDomain: tenant.customDomain,
      domainStatus: tenant.domainStatus,
      settings: s,
    }),
    customDomain: tenant.customDomain,
    domainStatus: tenant.domainStatus,
    transportVersion: tenant.transportVersion,
    originWarnings: buildOriginWarnings(allowedOrigins, tenant.customDomain),
  };
}

/** Renames the app. Users who already set up MFA keep the old label. */
export async function renameTenant(
  tenantId: string,
  name: string
): Promise<void> {
  await adminDb.transaction(async (tx) => {
    const [tenant] = await tx
      .select({ name: tenants.name })
      .from(tenants)
      .where(eq(tenants.id, tenantId))
      .limit(1)
      .for("update");
    if (!tenant) throw new NotFoundError("Tenant");
    if (tenant.name === name) return;
    await tx
      .update(tenants)
      .set({ name, updatedAt: new Date() })
      .where(eq(tenants.id, tenantId));
    await tx.insert(riskLogs).values({
      tenantId,
      userId: null,
      eventType: "settings_updated",
      mfaTriggered: false,
      features: { appName: { from: tenant.name, to: name } },
    });
  });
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
        plan: tenants.plan,
        limitsStartAt: tenants.limitsStartAt,
      })
      .from(tenants)
      .where(eq(tenants.id, tenantId))
      .limit(1)
      .for("update");

    if (!tenant) {
      throw new NotFoundError("Tenant");
    }

    const current = tenant.settings as TenantSettings;
    const currentChoice: TokenTransportChoice =
      current.tokenTransport ?? "body";

    if (updates.tokenTransport === "cookie" && currentChoice !== "cookie") {
      requirePro(tenant, "Cookie sessions");
    }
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
      mobileApps: updates.mobileApps ?? current.mobileApps ?? [],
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

    if (currentChoice !== nextChoice) {
      await tx.insert(riskLogs).values({
        tenantId,
        userId: null,
        eventType: "transport_changed",
        mfaTriggered: false,
        features: { from: currentChoice, to: nextChoice },
      });
    }

    // Other settings changes, with before/after, for the audit trail.
    const changes: Record<string, { from: unknown; to: unknown }> = {};
    if (merged.riskThreshold !== current.riskThreshold) {
      changes.riskThreshold = {
        from: current.riskThreshold,
        to: merged.riskThreshold,
      };
    }
    if (merged.failOpen !== current.failOpen) {
      changes.failOpen = { from: current.failOpen, to: merged.failOpen };
    }
    for (const list of ["allowedOrigins", "mobileApps"] as const) {
      const before = current[list] ?? [];
      if (JSON.stringify(merged[list]) !== JSON.stringify(before)) {
        changes[list] = { from: before, to: merged[list] };
      }
    }
    if (Object.keys(changes).length > 0) {
      await tx.insert(riskLogs).values({
        tenantId,
        userId: null,
        eventType: "settings_updated",
        mfaTriggered: false,
        features: changes as unknown as Record<string, unknown>,
      });
    }

    return updated.settings as TenantSettings;
  });
}
