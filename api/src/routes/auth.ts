import { Context, Hono, type MiddlewareHandler } from "hono";
import {
  AuthenticationError,
  ConflictError,
  ForbiddenError,
  ValidationError,
} from "../utils/error";
import {
  registerUserSchema,
  verifyUserEmailSchema,
  loginUserSchema,
  userForgotPasswordSchema,
  userResetPasswordSchema,
} from "../validators/user.validator";
import {
  registerUser,
  userForgotPassword,
  userResetPassword,
  verifyUserEmail,
} from "../services/user.service";
import {
  confirmRefreshToken,
  loginUser,
  logoutUser,
  refreshAccessToken,
  type LoginOutput,
} from "../services/auth.service";
import {
  exchangeOAuthCode,
  getSignInProviders,
} from "../services/oauth.service";
import { oauthExchangeSchema } from "../validators/oauth.validator";
import { noteSdkVersion, sdkVersion } from "../services/sdk-version.service";
import { successResponse } from "../utils/response";
import { userAuth } from "../middleware/user-auth";
import { adminDb } from "../db";
import { tenants, users } from "../db/schema";
import { and, eq } from "drizzle-orm";
import {
  disableMfa,
  enableMfa,
  getMfaStatus,
  setupMfa,
  verifyMfaChallenge,
} from "../services/mfa.service";
import {
  mfaCodeSchema,
  mfaDisableSchema,
  mfaVerifySchema,
} from "../validators/mfa.validator";
import { credentialStuffingGuard } from "../middleware/credential-stuffing";
import { signUpRateLimit } from "../middleware/rate-limit";
import {
  recordFailedAttempt,
  recordSuccessfulLogin,
} from "../lib/credential-stuffing";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { env } from "../config/env";
import { signInSource, visitorIp } from "../lib/client-ip";
import { verifyRefreshToken } from "../utils/jwt";

import {
  buildHostUrl,
  buildTransportWire,
  resolveRefreshMatrix,
} from "../lib/transport";

/**
 * Cookie attributes helper (Section 7.6).
 * One helper owns cookie attributes; no Domain attribute (host-only).
 */
function isSecureCookie(hostUrl: string | null): boolean {
  return (
    env.NODE_ENV === "production" || Boolean(hostUrl?.startsWith("https://"))
  );
}

function setRefreshCookie(
  c: Context,
  token: string,
  maxAgeSeconds: number,
  hostUrl: string | null
): void {
  setCookie(c, "sentinel_refresh", token, {
    httpOnly: true,
    secure: isSecureCookie(hostUrl),
    sameSite: "Strict",
    maxAge: maxAgeSeconds,
    path: "/",
  });
}

function deleteRefreshCookie(c: Context, hostUrl: string | null): void {
  deleteCookie(c, "sentinel_refresh", {
    httpOnly: true,
    secure: isSecureCookie(hostUrl),
    sameSite: "Strict",
    path: "/",
    maxAge: 0,
  });
}

// Origin allowlist & no-Origin+cookie checks are enforced for all /api/* routes
// by tenantOriginGuard before any route handler runs.

async function readOptionalRefreshBodyToken(
  c: Context
): Promise<string | undefined> {
  try {
    const body = (await c.req.json()) as { refreshToken?: unknown } | null;
    if (
      body &&
      typeof body.refreshToken === "string" &&
      body.refreshToken.length > 0
    ) {
      return body.refreshToken;
    }
  } catch {
    // Empty or non-JSON body is valid for cookie-carrier requests.
  }
  return undefined;
}

const logoutMeta = (c: Context) => ({
  ipAddress: visitorIp(c),
  userAgent: c.req.header("user-agent") ?? null,
});

/**
 * The response for a finished first step of sign-in (password or Google):
 * an MFA challenge, or tokens with the refresh token in the body or an
 * HttpOnly cookie depending on the tenant's transport.
 */
function loginResponse(c: Context, output: LoginOutput) {
  const { refreshToken, cookieMaxAgeSeconds, ...result } = output;
  const tCtx = c.get("transportContext");
  const originHeader = c.req.header("Origin");

  if (result.mfaRequired || !refreshToken) {
    const transport = buildTransportWire(tCtx, {
      carrier: "body",
      migration: "none",
      originHeader,
    });
    return successResponse(c, { ...result, transport }, 200);
  }

  const carrier = tCtx.cookieAllowed ? "cookie" : "body";
  const transport = buildTransportWire(tCtx, {
    carrier,
    migration: "none",
    originHeader,
  });

  if (carrier === "cookie") {
    if (cookieMaxAgeSeconds === undefined) {
      throw new Error(
        "cookieMaxAgeSeconds missing when refreshToken was issued"
      );
    }
    setRefreshCookie(c, refreshToken, cookieMaxAgeSeconds, transport.hostUrl);
    return successResponse(c, { ...result, transport }, 200);
  }

  return successResponse(c, { ...result, refreshToken, transport }, 200);
}

/** Notes which SDK version the visitor uses, for hints in the dashboard. */
const noteSdk: MiddlewareHandler = async (c, next) => {
  if (!c.get("isTenantServer")) {
    await noteSdkVersion(c.get("tenantId"), sdkVersion(c));
  }
  await next();
};

const auth = new Hono();
auth.post("/register", signUpRateLimit, noteSdk, async (c) => {
  const tenantId = c.get("tenantId");
  const body = await c.req.json().catch(() => {
    throw new ValidationError("Request body must be a valid json");
  });
  const parsed = registerUserSchema.safeParse(body);
  if (!parsed.success) {
    throw new ValidationError(
      parsed.error.issues.map((i) => i.message).join(", ")
    );
  }

  const result = await registerUser({
    tenantId,
    ...parsed.data,
    fromTenantServer: c.get("isTenantServer"),
    sdkVersion: sdkVersion(c),
  });

  return successResponse(c, result, 201);
});

auth.post("/verify-email", async (c) => {
  const tenantId = c.get("tenantId");

  const body = await c.req.json().catch(() => {
    throw new ValidationError("Request body must be a valid json");
  });

  const parsed = verifyUserEmailSchema.safeParse(body);
  if (!parsed.success) {
    throw new ValidationError(
      parsed.error.issues.map((i) => i.message).join(", ")
    );
  }

  const result = await verifyUserEmail({
    tenantId,
    email: parsed.data.email,
    otp: parsed.data.otp,
    password: parsed.data.password,
  });
  return successResponse(c, result, 200);
});

//Not to confuse credential stuffing guard with rate limiting although they look quite similar. Rate limit will limit for an instant and ll allow as soon as tokens start to refill. But this guard tracks wrong attempts and hard lock that ip for 30 minutes even if rate limit allows it.
auth.post("/login", credentialStuffingGuard, noteSdk, async (c) => {
  const tenantId = c.get("tenantId");
  const ip = visitorIp(c);
  const source = signInSource(c);
  const userAgent = c.req.header("user-agent") ?? "unknown";
  const body = await c.req.json().catch(() => {
    throw new ValidationError("Request body must be a valid json.");
  });
  const parsed = loginUserSchema.safeParse(body);

  if (!parsed.success) {
    throw new ValidationError(
      parsed.error.issues.map((i) => i.message).join(", ")
    );
  }
  try {
    const { refreshToken, cookieMaxAgeSeconds, ...result } = await loginUser({
      tenantId,
      email: parsed.data.email,
      password: parsed.data.password,
      ipAddress: ip,
      userAgent,
      fingerprint: parsed.data.fingerprint ?? null,
      traceId: c.get("requestId"),
    });
    if (source !== null) {
      await recordSuccessfulLogin(source, parsed.data.email);
    }
    return loginResponse(c, { refreshToken, cookieMaxAgeSeconds, ...result });
  } catch (error) {
    //log failed attempt before re-throwing
    if (
      error instanceof AuthenticationError ||
      error instanceof ForbiddenError
    ) {
      // The audit row (with user, IP and reason) is written by loginUser.
      if (source !== null) {
        await recordFailedAttempt(source, parsed.data.email);
      }
    }
    throw error;
  }
});

// Which extra sign-in methods this app offers (drives the login component).
auth.get("/providers", noteSdk, async (c) => {
  return successResponse(c, await getSignInProviders(c.get("tenantId")), 200);
});

// Finishes Sign in with Google: the one-time code from the redirect plus the
// SDK's PKCE verifier. Answers exactly like /login (MFA or tokens).
auth.post("/oauth/exchange", async (c) => {
  const body = await c.req.json().catch(() => {
    throw new ValidationError("Request body must be a valid json.");
  });
  const parsed = oauthExchangeSchema.safeParse(body);
  if (!parsed.success) {
    throw new ValidationError(
      parsed.error.issues.map((i) => i.message).join(", ")
    );
  }
  const output = await exchangeOAuthCode({
    tenantId: c.get("tenantId"),
    code: parsed.data.code,
    codeVerifier: parsed.data.codeVerifier,
    ipAddress: visitorIp(c),
    userAgent: c.req.header("user-agent") ?? "unknown",
    fingerprint: parsed.data.fingerprint ?? null,
    traceId: c.get("requestId"),
  });
  return loginResponse(c, output);
});

auth.post("/logout", async (c) => {
  const tenantId = c.get("tenantId");
  const tCtx = c.get("transportContext");
  const originHeader = c.req.header("Origin");

  const bodyToken = await readOptionalRefreshBodyToken(c);
  const cookieToken = getCookie(c, "sentinel_refresh");
  const refreshToken = bodyToken ?? cookieToken;
  const shouldClearCookie = Boolean(cookieToken) || tCtx.hostMatch;

  // Always clear any existing refresh cookie on the tenant's host (or when a
  // cookie was sent), even if the presented token is expired or invalid.
  if (shouldClearCookie) {
    deleteRefreshCookie(c, buildHostUrl(tCtx, originHeader));
  }

  if (refreshToken) {
    let payload: ReturnType<typeof verifyRefreshToken> | null;
    try {
      payload = verifyRefreshToken(refreshToken);
    } catch {
      payload = null;
    }

    if (payload && payload.tenantId === tenantId) {
      await logoutUser(tenantId, payload.sub, "", refreshToken, logoutMeta(c));
      return successResponse(c, { message: "Logged out successfully!" }, 200);
    }

    // Expired/invalid refresh token: if no access token is present, logout is
    // idempotent (cookie already cleared above). If X-User-Token is present,
    // fall through so it can still revoke the session.
    if (!c.req.header("X-User-Token")) {
      return successResponse(c, { message: "Logged out successfully!" }, 200);
    }
  }

  // Fallback: validate user with userAuth
  await userAuth(c, async () => {});

  const userId = c.get("userId");
  const token = c.req.header("X-User-Token");
  if (!token) {
    throw new ValidationError("Token absent with request");
  }

  await logoutUser(tenantId, userId!, token, undefined, logoutMeta(c));
  return successResponse(c, { message: "Logged out successfully!" }, 200);
});

auth.post("/refresh", async (c) => {
  const tenantId = c.get("tenantId");
  const tCtx = c.get("transportContext");
  const originHeader = c.req.header("Origin");

  const bodyToken = await readOptionalRefreshBodyToken(c);
  const cookieToken = getCookie(c, "sentinel_refresh");

  const inputCarrier = bodyToken ? "body" : cookieToken ? "cookie" : null;
  const refreshToken = bodyToken ?? cookieToken;

  if (!inputCarrier || !refreshToken) {
    throw new AuthenticationError(
      "Refresh token is missing",
      "REFRESH_TOKEN_MISSING"
    );
  }

  const matrix = resolveRefreshMatrix(inputCarrier, tCtx.mode, tCtx.hostMatch);
  if (matrix.reject === "HOST_MISMATCH") {
    throw new ForbiddenError(
      "Refresh cookie must be sent to the tenant's custom domain",
      "HOST_MISMATCH"
    );
  }

  const result = await refreshAccessToken(tenantId, refreshToken);
  const transport = buildTransportWire(tCtx, {
    carrier: matrix.responseCarrier,
    migration: matrix.migration,
    originHeader,
  });

  if (
    matrix.responseCarrier === "cookie" ||
    matrix.responseCarrier === "both"
  ) {
    setRefreshCookie(
      c,
      result.refreshToken,
      result.cookieMaxAgeSeconds,
      transport.hostUrl
    );
  }

  const responseData: {
    accessToken: string;
    refreshToken?: string;
    transport: typeof transport;
  } = {
    accessToken: result.accessToken,
    transport,
  };

  if (matrix.responseCarrier === "body" || matrix.responseCarrier === "both") {
    responseData.refreshToken = result.refreshToken;
  }

  return successResponse(c, responseData, 200);
});

auth.post("/transport-confirm", async (c) => {
  const tenantId = c.get("tenantId");
  const tCtx = c.get("transportContext");
  const originHeader = c.req.header("Origin");

  const bodyToken = await readOptionalRefreshBodyToken(c);
  const cookieToken = getCookie(c, "sentinel_refresh");
  const source = bodyToken ? "body" : cookieToken ? "cookie" : null;
  const token = bodyToken ?? cookieToken;

  if (!source || !token) {
    return successResponse(
      c,
      {
        transport: buildTransportWire(tCtx, {
          carrier: "body",
          migration: "failed",
          originHeader,
        }),
        reason: "no_token" as const,
      },
      200
    );
  }

  const check = await confirmRefreshToken(tenantId, token);
  if (!check.ok) {
    return successResponse(
      c,
      {
        transport: buildTransportWire(tCtx, {
          carrier: source,
          migration: "failed",
          originHeader,
        }),
        reason: check.reason,
      },
      200
    );
  }

  if (source === "cookie" && !tCtx.cookieAllowed) {
    return successResponse(
      c,
      {
        transport: buildTransportWire(tCtx, {
          carrier: "cookie",
          migration: "failed",
          originHeader,
        }),
        reason: "host_mismatch" as const,
      },
      200
    );
  }

  return successResponse(
    c,
    {
      transport: buildTransportWire(tCtx, {
        carrier: source,
        migration: "successful",
        originHeader,
      }),
    },
    200
  );
});

auth.post("/cookie-clear", async (c) => {
  const tCtx = c.get("transportContext");
  const originHeader = c.req.header("Origin");

  if (tCtx.mode === "cookie") {
    throw new ConflictError(
      "Cannot clear cookie while effective transport mode is cookie",
      "TRANSPORT_IS_COOKIE"
    );
  }

  if (!tCtx.hostMatch) {
    return successResponse(c, { cleared: false }, 200);
  }

  deleteRefreshCookie(c, buildHostUrl(tCtx, originHeader));
  return successResponse(c, { cleared: true }, 200);
});

auth.post("/forgot-password", async (c) => {
  const tenantId = c.get("tenantId");
  const ip = visitorIp(c);

  const body = await c.req.json().catch(() => {
    throw new ValidationError("Request body must be valid JSON");
  });

  const parsed = userForgotPasswordSchema.safeParse(body);
  if (!parsed.success) {
    throw new ValidationError(
      parsed.error.issues.map((i) => i.message).join(", ")
    );
  }

  await userForgotPassword(tenantId, parsed.data.email, ip ?? undefined);

  return successResponse(
    c,
    {
      message: "If this email is registered, a reset code has been sent.",
    },
    200
  );
});

auth.post("/reset-password", async (c) => {
  const tenantId = c.get("tenantId");
  const ip = visitorIp(c);

  const body = await c.req.json().catch(() => {
    throw new ValidationError("Request body must be valid JSON");
  });

  const parsed = userResetPasswordSchema.safeParse(body);
  if (!parsed.success) {
    throw new ValidationError(
      parsed.error.issues.map((i) => i.message).join(", ")
    );
  }

  await userResetPassword({
    tenantId,
    email: parsed.data.email,
    otp: parsed.data.otp,
    newPassword: parsed.data.newPassword,
    ipAddress: ip ?? undefined,
  });

  return successResponse(
    c,
    {
      message:
        "Password reset successfully. Please log in with your new password.",
    },
    200
  );
});

// The access token doesn't carry the MFA flag, so apps ask for it here.
auth.get("/mfa/status", userAuth, async (c) => {
  const result = await getMfaStatus(c.get("tenantId"), c.get("userId"));
  return successResponse(c, result, 200);
});

auth.post("/mfa/setup", userAuth, async (c) => {
  const tenantId = c.get("tenantId");
  const userId = c.get("userId");

  // Fetch tenant name and user email for QR code labeling
  const [tenant] = await adminDb
    .select({ name: tenants.name })
    .from(tenants)
    .where(eq(tenants.id, tenantId))
    .limit(1);

  const [user] = await adminDb
    .select({ email: users.email })
    .from(users)
    .where(and(eq(users.id, userId), eq(users.tenantId, tenantId)))
    .limit(1);

  const result = await setupMfa(
    userId,
    tenantId,
    tenant?.name ?? "SentinelAuth",
    user?.email ?? ""
  );

  return successResponse(c, result, 200);
});

auth.post("/mfa/enable", userAuth, async (c) => {
  const tenantId = c.get("tenantId");
  const userId = c.get("userId");

  const body = await c.req.json().catch(() => {
    throw new ValidationError("Request body must be valid JSON");
  });

  const parsed = mfaCodeSchema.safeParse(body);
  if (!parsed.success) {
    throw new ValidationError(
      parsed.error.issues.map((i) => i.message).join(", ")
    );
  }

  await enableMfa(tenantId, userId, parsed.data.code);

  return successResponse(c, { message: "MFA enabled successfully" }, 200);
});

auth.post("/mfa/disable", userAuth, async (c) => {
  const tenantId = c.get("tenantId");
  const userId = c.get("userId")!;

  const body = await c.req.json().catch(() => {
    throw new ValidationError("Request body must be valid JSON");
  });

  const parsed = mfaDisableSchema.safeParse(body);
  if (!parsed.success) {
    throw new ValidationError(
      parsed.error.issues.map((i) => i.message).join(", ")
    );
  }

  await disableMfa({
    tenantId,
    userId,
    password: parsed.data.password,
    code: parsed.data.code,
  });

  return successResponse(c, { message: "MFA disabled successfully" }, 200);
});

// Note: NOT behind userAuth — user isn't authenticated yet at this point
auth.post("/mfa/verify", async (c) => {
  const tenantId = c.get("tenantId");
  const ip = visitorIp(c);
  const body = await c.req.json().catch(() => {
    throw new ValidationError("Request body must be valid JSON");
  });

  const parsed = mfaVerifySchema.safeParse(body);
  if (!parsed.success) {
    throw new ValidationError(
      parsed.error.issues.map((i) => i.message).join(", ")
    );
  }

  const { refreshToken, cookieMaxAgeSeconds, ...result } =
    await verifyMfaChallenge({
      tenantId,
      sessionChallenge: parsed.data.sessionChallenge,
      code: parsed.data.code,
      ipAddress: ip ?? undefined,
      userAgent: c.req.header("user-agent") ?? null,
      fingerprint: parsed.data.fingerprint ?? null,
    });

  const tCtx = c.get("transportContext");
  const originHeader = c.req.header("Origin");
  const carrier = tCtx.cookieAllowed ? "cookie" : "body";
  const transport = buildTransportWire(tCtx, {
    carrier,
    migration: "none",
    originHeader,
  });

  if (carrier === "cookie") {
    setRefreshCookie(c, refreshToken, cookieMaxAgeSeconds, transport.hostUrl);
    return successResponse(c, { ...result, transport }, 200);
  }

  return successResponse(c, { ...result, refreshToken, transport }, 200);
});
export default auth;
