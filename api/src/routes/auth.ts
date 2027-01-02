import { accountSecurity } from "./account-security";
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
import {
  confirmPhoneReplacement,
  finishPhoneReplacement,
  resendSignInCode,
  startPhoneReplacement,
  verifyMfaChallenge,
  type MfaVerifyOutput,
} from "../services/mfa.service";
import { deleteOwnAccount } from "../services/user-management.service";
import {
  deleteAccountSchema,
  mfaConfirmSchema,
  mfaFinishSchema,
  mfaRecoverSchema,
  mfaResendSchema,
  mfaVerifySchema,
} from "../validators/mfa.validator";
import { noStore, readBody, twoFactorSettings } from "./two-factor";
import {
  appCodeGuard,
  appCodeSource,
  credentialStuffingGuard,
} from "../middleware/credential-stuffing";
import { signUpRateLimit } from "../middleware/rate-limit";
import { limitWrongPasswords } from "../lib/account-limits";
import { countAttempt } from "../lib/credential-stuffing";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { env } from "../config/env";
import { signInSource, userAgent, visitorIp } from "../lib/client-ip";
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
  userAgent: userAgent(c),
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

auth.post("/verify-email", appCodeGuard, async (c) => {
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

  const { email, otp, password } = parsed.data;
  const result = await countAttempt(appCodeSource(c), email, () =>
    verifyUserEmail({ tenantId, email, otp, password })
  );
  return successResponse(c, result, 200);
});

//Not to confuse credential stuffing guard with rate limiting although they look quite similar. Rate limit will limit for an instant and ll allow as soon as tokens start to refill. But this guard tracks wrong attempts and hard lock that ip for 30 minutes even if rate limit allows it.
auth.post("/login", credentialStuffingGuard, noteSdk, async (c) => {
  const tenantId = c.get("tenantId");
  const ip = visitorIp(c);
  const body = await c.req.json().catch(() => {
    throw new ValidationError("Request body must be a valid json.");
  });
  const parsed = loginUserSchema.safeParse(body);

  if (!parsed.success) {
    throw new ValidationError(
      parsed.error.issues.map((i) => i.message).join(", ")
    );
  }
  const { email, password, fingerprint } = parsed.data;
  const source = signInSource(c);
  const output = await countAttempt(
    source,
    email,
    () =>
      limitWrongPasswords({ to: tenantId, email }, source, () =>
        loginUser({
          tenantId,
          email,
          password,
          ipAddress: ip,
          userAgent: userAgent(c) ?? "unknown",
          fingerprint: fingerprint ?? null,
          traceId: c.get("requestId"),
          isMobileApp: c.get("isMobileApp"),
        })
      ),
    // Also "confirm your email first": it shows that there is an account.
    (error) =>
      error instanceof AuthenticationError || error instanceof ForbiddenError
  );
  return loginResponse(c, output);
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
    userAgent: userAgent(c) ?? "unknown",
    fingerprint: parsed.data.fingerprint ?? null,
    traceId: c.get("requestId"),
    isMobileApp: c.get("isMobileApp"),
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

auth.post("/reset-password", appCodeGuard, async (c) => {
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

  await countAttempt(appCodeSource(c), parsed.data.email, () =>
    userResetPassword({ tenantId, ...parsed.data, ipAddress: ip ?? undefined })
  );

  return successResponse(
    c,
    {
      message:
        "Password reset successfully. Please log in with your new password.",
    },
    200
  );
});

// Two-factor. Everything that isn't here is for someone signed in.
auth.use("/mfa/*", noStore);

const signInMeta = (c: Context) => ({
  ipAddress: visitorIp(c),
  userAgent: userAgent(c),
  isMobileApp: c.get("isMobileApp"),
});

/** Tokens for a finished second step, the refresh token as the app wants it. */
function signedInResponse(c: Context, output: MfaVerifyOutput) {
  const { refreshToken, cookieMaxAgeSeconds, ...result } = output;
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
}

auth.post("/mfa/verify", appCodeGuard, async (c) => {
  const input = await readBody(c, mfaVerifySchema);
  const output = await countAttempt(
    appCodeSource(c),
    input.sessionChallenge,
    () =>
      verifyMfaChallenge({
        ...input,
        ...signInMeta(c),
        tenantId: c.get("tenantId"),
      })
  );
  return signedInResponse(c, output);
});

// Not through countAttempt(): getting another code proves nothing, so it must
// not forgive earlier wrong ones.
auth.post("/mfa/resend", appCodeGuard, async (c) => {
  const { sessionChallenge } = await readBody(c, mfaResendSchema);
  await resendSignInCode(c.get("tenantId"), sessionChallenge);
  return successResponse(
    c,
    { message: "We sent another code. It can take a minute to arrive." },
    200
  );
});

// A lost phone: a recovery code, the new phone's first code, and then the
// confirmation that the new recovery codes are saved.
auth.post("/mfa/recover", appCodeGuard, async (c) => {
  const input = await readBody(c, mfaRecoverSchema);
  const phone = await countAttempt(
    appCodeSource(c),
    input.sessionChallenge,
    () =>
      startPhoneReplacement({
        ...input,
        ...signInMeta(c),
        tenantId: c.get("tenantId"),
      })
  );
  return successResponse(c, phone, 200);
});

auth.post("/mfa/recover/confirm", appCodeGuard, async (c) => {
  const { setupToken, code } = await readBody(c, mfaConfirmSchema);
  const recoveryCodes = await confirmPhoneReplacement(
    c.get("tenantId"),
    setupToken,
    code
  );
  return successResponse(c, { recoveryCodes }, 200);
});

auth.post("/mfa/recover/finish", appCodeGuard, async (c) => {
  const input = await readBody(c, mfaFinishSchema);
  const output = await finishPhoneReplacement({
    ...input,
    ...signInMeta(c),
    tenantId: c.get("tenantId"),
  });
  return signedInResponse(c, output);
});

auth.route(
  "/mfa",
  twoFactorSettings(userAuth, (c) => ({
    tenantId: c.get("tenantId"),
    userId: c.get("userId"),
  }))
);

auth.route(
  "/",
  accountSecurity(userAuth, (c) => ({
    tenantId: c.get("tenantId"),
    userId: c.get("userId"),
  }))
);

// Only for customers with a mobile app: app stores ask for it. On a website it
// would let users leave without the customer having planned for it.
auth.post("/delete-account", userAuth, async (c) => {
  if (!c.get("tenantSettings").mobileApps?.length) {
    throw new ForbiddenError(
      "This app doesn't let users delete their account themselves. Ask its support.",
      "ACCOUNT_DELETION_OFF"
    );
  }
  const proof = await readBody(c, deleteAccountSchema);
  await deleteOwnAccount(c.get("tenantId"), c.get("userId"), proof);
  return successResponse(c, { message: "Your account was deleted" }, 200);
});

export default auth;
