import { Hono } from "hono";
import { ValidationError } from "../utils/error";
import {
  confirmDashboardPhoneReplacement,
  dashboardAccount,
  finishDashboardPhoneReplacement,
  loginTenant,
  logoutTenant,
  startDashboardPhoneReplacement,
  verifyDashboardLogin,
  type DashboardLogin,
} from "../services/tenant-auth.service";
import { openSecurityLink } from "../services/two-factor.service";
import {
  customerProofSchema,
  mfaConfirmSchema,
  mfaFinishSchema,
  mfaRecoverSchema,
  mfaVerifySchema,
  securityLinkSchema,
} from "../validators/mfa.validator";
import { noStore, readBody, twoFactorSettings } from "./two-factor";
import { accountSecurity } from "./account-security";
import ownerRoutes from "./owner";
import riskCheckReportRoutes from "./risk-check-report";
import customerWebhookRoutes from "./customer-webhooks";
import { findOwner } from "../services/owner.service";
import { deleteCookie, setCookie } from "hono/cookie";
import type { Context } from "hono";
import { getCookieValues, parentCookieDomain } from "../lib/cookies";
import { z } from "zod";
import { env } from "../config/env";
import { successResponse } from "../utils/response";
import { dashboardAuth } from "../middleware/dashboard-auth";
import {
  getTenantSettings,
  renameTenant,
  updateTenantSettings,
} from "../services/tenant-settings.service";
import { updateTenantSchema } from "../validators/tenant.validator";
import { updateSettingsSchema } from "../validators/settings.validator";
import { googleSignInUpdateSchema } from "../validators/oauth.validator";
import {
  getGoogleSignInSettings,
  updateGoogleSignInSettings,
} from "../services/google-signin.service";
import {
  getTenantKeys,
  revokePreviousSecretKey,
  rollPublishableKey,
  rollSecretKey,
  rotateSigningKey,
} from "../services/key-rotation.service";
import {
  getAuditEventTypes,
  getAuditLogs,
} from "../services/audit-log.service";
import { getAnalyticsOverview } from "../services/analytics-overview.service";
import {
  auditLogQuerySchema,
  type AuditLogQuery,
} from "../validators/audit-log.validator";
import {
  auditLogCsv,
  logAuditExport,
} from "../services/audit-log-export.service";
import {
  gdprDeleteUser,
  listTenantUsers,
  resetUserTwoFactor,
  setUserBlocked,
} from "../services/user-management.service";
import { userListQuerySchema } from "../validators/user-management.validator";
import {
  getLoginVolume,
  getMfaRate,
  getRiskDistribution,
} from "../services/analytics.service";
import {
  loginVolumeQuerySchema,
  mfaRateQuerySchema,
  riskDistributionQuerySchema,
  analyticsOverviewQuerySchema,
} from "../validators/analytics.validator";
import {
  createPortalLink,
  createProCheckout,
} from "../services/paddle.service";
import {
  getBillingOverview,
  getPlanSummary,
  setExtraEmailsCap,
} from "../services/billing.service";
import { EXTRA_EMAILS } from "../config/plans";
import {
  getBotCheckSettings,
  updateBotCheckSettings,
} from "../services/bot-check.service";
import { botCheckUpdateSchema } from "../validators/bot-check.validator";
import { loginSchema } from "../validators/dashboard.validator";
import { clientIp, dashboardSource, userAgent } from "../lib/client-ip";
import { limitWrongPasswords } from "../lib/account-limits";
import { countAttempt } from "../lib/credential-stuffing";
import {
  customerCodeGuard,
  customerCodeSource,
  dashboardLoginGuard,
} from "../middleware/credential-stuffing";
import { tenantRateLimit } from "../middleware/rate-limit";
import { DOMAIN_VERIFY_RATE_LIMIT } from "../lib/rate-limiter";
import {
  deleteCustomDomain,
  getDomainState,
  setCustomDomain,
  verifyCustomDomain,
} from "../services/domain.service";

const dashboard = new Hono();

/**
 * The dashboard session cookie's Domain. Empty COOKIE_DOMAIN leaves it out,
 * so the cookie belongs to the one host that set it (the dashboard, when its
 * API calls go through the dashboard's own origin) and no sibling subdomain
 * ever receives it.
 */
function sessionCookieDomain(): { domain?: string } {
  return env.COOKIE_DOMAIN ? { domain: env.COOKIE_DOMAIN } : {};
}

/**
 * Deletes a session cookie left on the parent domain by an earlier
 * COOKIE_DOMAIN setting. A host-only cookie can't replace it (deleting needs
 * the same Domain), and browsers send it first, so it would shadow every new
 * login.
 */
function clearParentDomainCookie(c: Context): void {
  if (env.COOKIE_DOMAIN) return;
  const parent = parentCookieDomain(c.req.header("Host"));
  if (!parent) return;
  deleteCookie(c, "dashboard_session", {
    path: "/",
    domain: parent,
    secure: env.NODE_ENV === "production",
  });
}

const visitor = (c: Context) => ({
  ipAddress: clientIp(c),
  userAgent: userAgent(c),
});

/** Signs in: the session goes into a cookie that scripts can't read. */
function loggedIn(
  c: Context,
  login: DashboardLogin & { recoveryCodesLeft?: number }
) {
  const { rawToken, ...result } = login;
  clearParentDomainCookie(c);
  setCookie(c, "dashboard_session", rawToken, {
    httpOnly: true,
    secure: env.NODE_ENV === "production",
    sameSite: "Strict",
    maxAge: 24 * 60 * 60,
    path: "/",
    ...sessionCookieDomain(),
  });
  return successResponse(
    c,
    { ...result, mfaRequired: false, message: "Logged in successfully" },
    200
  );
}

dashboard.post("/login", dashboardLoginGuard, async (c) => {
  const body = await c.req.json().catch(() => {
    throw new ValidationError("Request body must be valid json");
  });

  const parsed = loginSchema.safeParse(body);
  if (!parsed.success) {
    throw new ValidationError(
      parsed.error.issues.map((i) => i.message).join(", ")
    );
  }
  const source = dashboardSource(c);
  const email = parsed.data.adminEmail;
  const result = await countAttempt(source, email, () =>
    limitWrongPasswords({ to: "dashboard", email }, source, () =>
      loginTenant(parsed.data, visitor(c))
    )
  );

  if (result.mfaRequired) return successResponse(c, result, 200);
  return loggedIn(c, result);
});

// ─── Two-factor ───────────────────────────────────────────────────────────────
dashboard.use("/mfa/*", noStore);

dashboard.post("/mfa/verify", customerCodeGuard, async (c) => {
  const { sessionChallenge, code, recoveryCode } = await readBody(
    c,
    mfaVerifySchema
  );
  const login = await countAttempt(
    customerCodeSource(c),
    sessionChallenge,
    () =>
      verifyDashboardLogin(sessionChallenge, { code, recoveryCode }, visitor(c))
  );
  return loggedIn(c, login);
});

dashboard.post("/mfa/recover", customerCodeGuard, async (c) => {
  const { sessionChallenge, recoveryCode } = await readBody(
    c,
    mfaRecoverSchema
  );
  const phone = await countAttempt(
    customerCodeSource(c),
    sessionChallenge,
    () =>
      startDashboardPhoneReplacement(sessionChallenge, recoveryCode, visitor(c))
  );
  return successResponse(c, phone, 200);
});

dashboard.post("/mfa/recover/confirm", customerCodeGuard, async (c) => {
  const { setupToken, code } = await readBody(c, mfaConfirmSchema);
  const recoveryCodes = await confirmDashboardPhoneReplacement(
    setupToken,
    code
  );
  return successResponse(c, { recoveryCodes }, 200);
});

dashboard.post("/mfa/recover/finish", customerCodeGuard, async (c) => {
  const { setupToken } = await readBody(c, mfaFinishSchema);
  return loggedIn(
    c,
    await finishDashboardPhoneReplacement(setupToken, visitor(c))
  );
});

dashboard.route(
  "/mfa",
  twoFactorSettings(dashboardAuth, (c) => dashboardAccount(c.get("tenantId")))
);

dashboard.route("/owner", ownerRoutes);
dashboard.route("/risk-check", riskCheckReportRoutes);
dashboard.route("/webhooks", customerWebhookRoutes);

dashboard.route(
  "/",
  accountSecurity(dashboardAuth, (c) => dashboardAccount(c.get("tenantId")))
);

// The button behind a link in our emails ("This wasn't me"). The link is the
// proof: whoever opens it needn't be signed in, or have a dashboard at all.
dashboard.post("/security-link", async (c) => {
  const { token } = await readBody(c, securityLinkSchema);
  return successResponse(c, await openSecurityLink(token, visitor(c)), 200);
});

// No session required: logging out must always work, including when the
// browser only holds expired or stale cookies. Every presented session is
// revoked and every cookie variant cleared.
dashboard.post("/logout", async (c) => {
  for (const token of getCookieValues(
    c.req.header("Cookie"),
    "dashboard_session"
  )) {
    await logoutTenant(token);
  }
  deleteCookie(c, "dashboard_session", {
    path: "/",
    ...sessionCookieDomain(),
  });
  clearParentDomainCookie(c);
  return successResponse(c, { message: "Logged out successfully" }, 200);
});
dashboard.get("/me", dashboardAuth, async (c) => {
  return successResponse(
    c,
    {
      tenantId: c.get("tenantId"),
      tenantName: c.get("tenantName"),
      settings: c.get("tenantSettings"),
      plan: await getPlanSummary(c.get("tenantId")),
      isOwner: (await findOwner(c.get("tenantId"))) !== null,
    },
    200
  );
});

dashboard.put("/me", dashboardAuth, async (c) => {
  const body = await c.req.json().catch(() => {
    throw new ValidationError("Request body must be a valid JSON");
  });
  const parsed = updateTenantSchema.safeParse(body);
  if (!parsed.success) {
    throw new ValidationError(
      parsed.error.issues.map((i) => i.message).join(", ")
    );
  }
  const tenantId = c.get("tenantId");
  await renameTenant(tenantId, parsed.data.name);
  return successResponse(c, { tenantId, tenantName: parsed.data.name }, 200);
});

dashboard.get("/settings", dashboardAuth, async (c) => {
  const tenantId = c.get("tenantId");
  const settings = await getTenantSettings(tenantId);
  return successResponse(c, settings, 200);
});

dashboard.put("/settings", dashboardAuth, async (c) => {
  const tenantId = c.get("tenantId");
  const body = await c.req.json().catch(() => {
    throw new ValidationError("Request body must be a valid JSON");
  });
  const parsed = updateSettingsSchema.safeParse(body);
  if (!parsed.success) {
    throw new ValidationError(
      parsed.error.issues.map((i) => i.message).join(", ")
    );
  }
  const updated = await updateTenantSettings(tenantId, parsed.data);
  return successResponse(c, updated, 200);
});

dashboard.get("/google-signin", dashboardAuth, async (c) => {
  return successResponse(
    c,
    await getGoogleSignInSettings(c.get("tenantId")),
    200
  );
});

dashboard.put("/google-signin", dashboardAuth, async (c) => {
  const body = await c.req.json().catch(() => {
    throw new ValidationError("Request body must be a valid JSON");
  });
  const parsed = googleSignInUpdateSchema.safeParse(body);
  if (!parsed.success) {
    throw new ValidationError(
      parsed.error.issues.map((i) => i.message).join(", ")
    );
  }
  return successResponse(
    c,
    await updateGoogleSignInSettings(c.get("tenantId"), parsed.data),
    200
  );
});

// Bot check on the app's sign-ups, with the tenant's own Turnstile keys.
dashboard.get("/bot-check", dashboardAuth, async (c) => {
  return successResponse(c, await getBotCheckSettings(c.get("tenantId")), 200);
});

dashboard.put("/bot-check", dashboardAuth, async (c) => {
  const body = await c.req.json().catch(() => {
    throw new ValidationError("Request body must be a valid JSON");
  });
  const parsed = botCheckUpdateSchema.safeParse(body);
  if (!parsed.success) {
    throw new ValidationError(
      parsed.error.issues.map((i) => i.message).join(", ")
    );
  }
  return successResponse(
    c,
    await updateBotCheckSettings(c.get("tenantId"), parsed.data),
    200
  );
});

// Plan, limits and this month's usage.
dashboard.get("/billing", dashboardAuth, async (c) => {
  return successResponse(c, await getBillingOverview(c.get("tenantId")), 200);
});

dashboard.post("/billing/checkout", dashboardAuth, async (c) => {
  return successResponse(c, await createProCheckout(c.get("tenantId")), 200);
});

const extraEmailsSchema = z.object({
  /** Whole dollars a month, or null to turn extra emails off. */
  capUsd: z.number().int().min(1).max(EXTRA_EMAILS.MAX_CAP_USD).nullable(),
});

dashboard.put("/billing/extra-emails", dashboardAuth, async (c) => {
  const body = extraEmailsSchema.safeParse(
    await c.req.json().catch(() => null)
  );
  if (!body.success) {
    throw new ValidationError(
      `Enter a whole amount from $1 to $${EXTRA_EMAILS.MAX_CAP_USD}`
    );
  }
  await setExtraEmailsCap(c.get("tenantId"), body.data.capUsd);
  return successResponse(c, await getBillingOverview(c.get("tenantId")), 200);
});

dashboard.post("/billing/portal", dashboardAuth, async (c) => {
  return successResponse(c, await createPortalLink(c.get("tenantId")), 200);
});

dashboard.get("/domain", dashboardAuth, async (c) => {
  const tenantId = c.get("tenantId");
  const result = await getDomainState(tenantId);
  return successResponse(c, result, 200);
});

dashboard.post("/domain", dashboardAuth, async (c) => {
  const tenantId = c.get("tenantId");
  const body = (await c.req.json().catch(() => {
    throw new ValidationError("Request body must be a valid JSON");
  })) as { domain?: unknown } | null;

  const result = await setCustomDomain(tenantId, body?.domain as string);
  return successResponse(c, result, 200);
});

dashboard.post(
  "/domain/verify",
  dashboardAuth,
  tenantRateLimit(DOMAIN_VERIFY_RATE_LIMIT),
  async (c) => {
    const tenantId = c.get("tenantId");
    const result = await verifyCustomDomain(tenantId);
    return successResponse(c, result, 200);
  }
);

dashboard.delete("/domain", dashboardAuth, async (c) => {
  const tenantId = c.get("tenantId");
  const result = await deleteCustomDomain(tenantId);
  return successResponse(c, result, 200);
});

// API keys. The publishable key and the token-verification public key are
// public, so they are always readable; the secret key is only ever returned
// by a roll, once.
dashboard.get("/keys", dashboardAuth, async (c) => {
  return successResponse(c, await getTenantKeys(c.get("tenantId")), 200);
});

dashboard.post("/keys/secret/roll", dashboardAuth, async (c) => {
  const result = await rollSecretKey(
    c.get("tenantId"),
    clientIp(c) ?? undefined
  );
  return successResponse(c, result, 200);
});

// For a key that leaked: without this it works for the rest of the 24 hours.
dashboard.post("/keys/secret/revoke-previous", dashboardAuth, async (c) => {
  await revokePreviousSecretKey(c.get("tenantId"), clientIp(c) ?? undefined);
  return successResponse(c, { message: "The old secret key is off" }, 200);
});

dashboard.post("/keys/publishable/roll", dashboardAuth, async (c) => {
  const result = await rollPublishableKey(
    c.get("tenantId"),
    clientIp(c) ?? undefined
  );
  return successResponse(c, result, 200);
});

// Signs every end user out; the dashboard asks for confirmation first.
dashboard.post("/keys/signing/rotate", dashboardAuth, async (c) => {
  const result = await rotateSigningKey(
    c.get("tenantId"),
    clientIp(c) ?? undefined
  );
  return successResponse(c, result, 200);
});
function auditLogQuery(c: Context): AuditLogQuery {
  const parsed = auditLogQuerySchema.safeParse(c.req.query());
  if (!parsed.success) {
    throw new ValidationError(
      parsed.error.issues.map((i) => i.message).join(", ")
    );
  }
  return parsed.data;
}

dashboard.get("/audit-logs", dashboardAuth, async (c) => {
  const result = await getAuditLogs(c.get("tenantId"), auditLogQuery(c));
  return successResponse(c, result, 200);
});

dashboard.get("/audit-logs/export", dashboardAuth, async (c) => {
  const filters = auditLogQuery(c);
  const tenantId = c.get("tenantId");
  await logAuditExport(tenantId, visitor(c));
  const parts = auditLogCsv(tenantId, filters);
  const encoder = new TextEncoder();
  // An error on the way breaks the download off, so that nobody takes half a
  // file for the whole.
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      const { done, value } = await parts.next();
      if (done) controller.close();
      else controller.enqueue(encoder.encode(value));
    },
    async cancel() {
      await parts.return(undefined);
    },
  });
  return c.body(body, 200, {
    "Content-Type": "text/csv; charset=utf-8",
    "Content-Disposition": 'attachment; filename="audit-log.csv"',
    "Cache-Control": "no-store",
  });
});

dashboard.get("/audit-logs/event-types", dashboardAuth, async (c) => {
  const types = await getAuditEventTypes(c.get("tenantId"));
  return successResponse(c, { types }, 200);
});

dashboard.get("/users", dashboardAuth, async (c) => {
  const tenantId = c.get("tenantId");

  const query = c.req.query();
  const parsed = userListQuerySchema.safeParse(query);

  if (!parsed.success) {
    throw new ValidationError(
      parsed.error.issues.map((i) => i.message).join(", ")
    );
  }

  const result = await listTenantUsers(tenantId, parsed.data);
  return successResponse(c, result, 200);
});

dashboard.delete("/users/:id", dashboardAuth, async (c) => {
  const tenantId = c.get("tenantId");
  const userId = c.req.param("id");

  if (!userId) {
    throw new ValidationError("User ID is required");
  }

  const result = await gdprDeleteUser(tenantId, userId);
  return successResponse(c, result, 200);
});

dashboard.post("/users/:id/reset-two-factor", dashboardAuth, async (c) => {
  const proof = await readBody(c, customerProofSchema);
  const result = await resetUserTwoFactor(
    c.get("tenantId"),
    c.req.param("id") ?? "",
    proof,
    visitor(c)
  );
  return successResponse(c, result, 200);
});

for (const blocked of [true, false]) {
  dashboard.post(
    `/users/:id/${blocked ? "block" : "unblock"}`,
    dashboardAuth,
    async (c) => {
      const userId = c.req.param("id") ?? "";
      await setUserBlocked(c.get("tenantId"), userId, blocked, visitor(c));
      return successResponse(c, { blocked }, 200);
    }
  );
}

// ─── Analytics ───────────────────────────────────────────────────────────────

dashboard.get("/analytics/login-volume", dashboardAuth, async (c) => {
  const tenantId = c.get("tenantId");
  const parsed = loginVolumeQuerySchema.safeParse(c.req.query());
  if (!parsed.success) {
    throw new ValidationError(
      parsed.error.issues.map((i) => i.message).join(", ")
    );
  }
  const { fromDate, toDate, granularity } = parsed.data;
  const result = await getLoginVolume(tenantId, fromDate, toDate, granularity);
  return successResponse(c, result, 200);
});

dashboard.get("/analytics/mfa-rate", dashboardAuth, async (c) => {
  const tenantId = c.get("tenantId");
  const parsed = mfaRateQuerySchema.safeParse(c.req.query());
  if (!parsed.success) {
    throw new ValidationError(
      parsed.error.issues.map((i) => i.message).join(", ")
    );
  }
  const { fromDate, toDate } = parsed.data;
  const result = await getMfaRate(tenantId, fromDate, toDate);
  return successResponse(c, result, 200);
});

dashboard.get("/analytics/risk-distribution", dashboardAuth, async (c) => {
  const tenantId = c.get("tenantId");
  const parsed = riskDistributionQuerySchema.safeParse(c.req.query());
  if (!parsed.success) {
    throw new ValidationError(
      parsed.error.issues.map((i) => i.message).join(", ")
    );
  }
  const { fromDate, toDate } = parsed.data;
  const result = await getRiskDistribution(tenantId, fromDate, toDate);
  return successResponse(c, result, 200);
});

dashboard.get("/analytics/overview", dashboardAuth, async (c) => {
  const parsed = analyticsOverviewQuerySchema.safeParse(c.req.query());
  if (!parsed.success) {
    throw new ValidationError(
      parsed.error.issues.map((i) => i.message).join(", ")
    );
  }
  const result = await getAnalyticsOverview(
    c.get("tenantId"),
    parsed.data.days
  );
  return successResponse(c, result, 200);
});

export default dashboard;
