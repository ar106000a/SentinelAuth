import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { and, eq } from "drizzle-orm";
import app from "../index.js";
import { adminDb } from "../db/index.js";
import {
  otpTokens,
  refreshTokenHistory,
  sessions,
  tenants,
  users,
} from "../db/schema/index.js";
import {
  encryptPrivateKey,
  generateOtp,
  generateRSAKeyPair,
  generateSecretKey,
} from "../utils/crypto.js";
import { signRefreshToken } from "../utils/jwt.js";
import { updateTenantSettings } from "../services/tenant-settings.service.js";
import {
  cleanupTenants,
  publishableKeyOf,
  withTenantKey,
} from "./utils/seed.js";

vi.mock("../services/email.service.js", () => ({
  sendOtpEmail: vi.fn().mockResolvedValue(undefined),
}));

const TENANT_EMAIL = "transport-phase2@sentineltest.com";
const USER_EMAIL = "transport-user@example.com";
const USER_PASSWORD = "SuperSecure!Password123";
const CUSTOM_DOMAIN = "auth.acme-transport.com";
const PLATFORM_HOST = "api.sentinel.local";
const SAME_SITE_ORIGIN = "https://app.acme-transport.com";
const CROSS_SITE_ORIGIN = "https://evil-site.com";

let tenantSecret: string;
let tenantPublishable: string;
let tenantId: string;
let userId: string;

function apiHeaders(extra: Record<string, string> = {}) {
  return withTenantKey(
    { "Content-Type": "application/json", ...extra },
    { secret: tenantSecret, publishable: tenantPublishable }
  );
}

function extractCookiePair(setCookie: string | null): string {
  expect(setCookie).toBeTruthy();
  return setCookie!.split(";")[0];
}

async function setTenantTransportState(params: {
  tokenTransport: "body" | "cookie";
  domainStatus?: "none" | "pending" | "verified" | "active" | "degraded";
  customDomain?: string | null;
}) {
  await adminDb
    .update(tenants)
    .set({
      customDomain:
        params.customDomain === undefined ? CUSTOM_DOMAIN : params.customDomain,
      domainStatus: params.domainStatus ?? "active",
      settings: {
        riskThreshold: 0.7,
        failOpen: true,
        allowedOrigins: [SAME_SITE_ORIGIN, CROSS_SITE_ORIGIN],
        tokenTransport: params.tokenTransport,
      },
    })
    .where(eq(tenants.id, tenantId));
}

beforeAll(async () => {
  await cleanupTenants([TENANT_EMAIL]);

  await app.fetch(
    new Request("http://localhost/tenants/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Transport Phase 2 Corp",
        adminEmail: TENANT_EMAIL,
        password: USER_PASSWORD,
      }),
    })
  );

  const { publicKey, privateKey } = await generateRSAKeyPair();
  const { rawSecret, secretKeyHash } = generateSecretKey();
  const privateKeyEncrypted = encryptPrivateKey(privateKey);
  tenantSecret = rawSecret;
  tenantPublishable = await publishableKeyOf(TENANT_EMAIL);

  await adminDb
    .update(tenants)
    .set({
      isVerified: true,
      customDomain: CUSTOM_DOMAIN,
      domainStatus: "active",
      settings: {
        riskThreshold: 0.7,
        failOpen: true,
        allowedOrigins: [SAME_SITE_ORIGIN, CROSS_SITE_ORIGIN],
        tokenTransport: "body",
      },
      publicKey,
      secretKeyHash,
      privateKeyEncrypted,
    })
    .where(eq(tenants.adminEmail, TENANT_EMAIL));

  const [tenant] = await adminDb
    .select({ id: tenants.id })
    .from(tenants)
    .where(eq(tenants.adminEmail, TENANT_EMAIL));
  tenantId = tenant.id;

  await app.fetch(
    new Request("http://localhost/api/auth/register", {
      method: "POST",
      headers: apiHeaders(),
      body: JSON.stringify({ email: USER_EMAIL, password: USER_PASSWORD }),
    })
  );

  const [user] = await adminDb
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.tenantId, tenantId), eq(users.email, USER_EMAIL)));
  userId = user.id;

  const { rawOtp, otpHash } = generateOtp();
  await adminDb
    .update(otpTokens)
    .set({ tokenHash: otpHash })
    .where(
      and(
        eq(otpTokens.userId, userId),
        eq(otpTokens.type, "email_verification")
      )
    );

  await app.fetch(
    new Request("http://localhost/api/auth/verify-email", {
      method: "POST",
      headers: apiHeaders(),
      body: JSON.stringify({ email: USER_EMAIL, otp: rawOtp }),
    })
  );
});

afterAll(async () => {
  await cleanupTenants([TENANT_EMAIL]);
});

describe("Phase 2 — Per-tenant transport matrix, confirm, cookie-clear, logout", () => {
  it("D3 & D8: platform-URL login for cookie-mode tenant returns body token, no Set-Cookie, and same-site hostUrl", async () => {
    await setTenantTransportState({ tokenTransport: "cookie" });

    const res = await app.fetch(
      new Request("http://localhost/api/auth/login", {
        method: "POST",
        headers: apiHeaders({ Host: PLATFORM_HOST, Origin: SAME_SITE_ORIGIN }),
        body: JSON.stringify({ email: USER_EMAIL, password: USER_PASSWORD }),
      })
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("set-cookie")).toBeNull();

    const json = (await res.json()) as {
      data: {
        refreshToken?: string;
        transport: {
          mode: string;
          carrier: string;
          hostUrl: string | null;
          migration: string;
        };
      };
    };
    expect(json.data.refreshToken).toBeTruthy();
    expect(json.data.transport.mode).toBe("cookie");
    expect(json.data.transport.carrier).toBe("body");
    expect(json.data.transport.hostUrl).toBe(`https://${CUSTOM_DOMAIN}`);
    expect(json.data.transport.migration).toBe("none");
  });

  it("D8: hostUrl is null when Origin is cross-site", async () => {
    await setTenantTransportState({ tokenTransport: "cookie" });

    const res = await app.fetch(
      new Request("http://localhost/api/auth/login", {
        method: "POST",
        headers: apiHeaders({ Host: PLATFORM_HOST, Origin: CROSS_SITE_ORIGIN }),
        body: JSON.stringify({ email: USER_EMAIL, password: USER_PASSWORD }),
      })
    );
    expect(res.status).toBe(200);
    const json = (await res.json()) as {
      data: { transport: { hostUrl: string | null } };
    };
    expect(json.data.transport.hostUrl).toBeNull();
  });

  it("7.2 Matrix: covers all 6 rows and HOST_MISMATCH does not rotate", async () => {
    // Start in body mode
    await setTenantTransportState({ tokenTransport: "body" });

    const loginRes = await app.fetch(
      new Request("http://localhost/api/auth/login", {
        method: "POST",
        headers: apiHeaders({ Host: PLATFORM_HOST }),
        body: JSON.stringify({ email: USER_EMAIL, password: USER_PASSWORD }),
      })
    );
    let currentToken = (
      (await loginRes.json()) as { data: { refreshToken: string } }
    ).data.refreshToken;

    // Row 1: body + body + any -> body, none
    const r1 = await app.fetch(
      new Request("http://localhost/api/auth/refresh", {
        method: "POST",
        headers: apiHeaders({ Host: PLATFORM_HOST }),
        body: JSON.stringify({ refreshToken: currentToken }),
      })
    );
    expect(r1.status).toBe(200);
    expect(r1.headers.get("set-cookie")).toBeNull();
    const b1 = (await r1.json()) as {
      data: {
        refreshToken?: string;
        transport: { carrier: string; migration: string };
      };
    };
    expect(b1.data.refreshToken).toBeTruthy();
    expect(b1.data.transport.carrier).toBe("body");
    expect(b1.data.transport.migration).toBe("none");
    currentToken = b1.data.refreshToken!;

    // Switch to cookie mode (does not revoke session)
    await setTenantTransportState({ tokenTransport: "cookie" });

    // Row 3: body + cookie + hostMatch=false -> body, none, no Set-Cookie
    const r3 = await app.fetch(
      new Request("http://localhost/api/auth/refresh", {
        method: "POST",
        headers: apiHeaders({ Host: PLATFORM_HOST }),
        body: JSON.stringify({ refreshToken: currentToken }),
      })
    );
    expect(r3.status).toBe(200);
    expect(r3.headers.get("set-cookie")).toBeNull();
    const b3 = (await r3.json()) as {
      data: {
        refreshToken?: string;
        transport: { carrier: string; migration: string };
      };
    };
    expect(b3.data.refreshToken).toBeTruthy();
    expect(b3.data.transport.carrier).toBe("body");
    expect(b3.data.transport.migration).toBe("none");
    currentToken = b3.data.refreshToken!;

    // Row 2: body + cookie + hostMatch=true -> both, pending, body token AND Set-Cookie
    const r2 = await app.fetch(
      new Request("http://localhost/api/auth/refresh", {
        method: "POST",
        headers: apiHeaders({ Host: CUSTOM_DOMAIN, Origin: SAME_SITE_ORIGIN }),
        body: JSON.stringify({ refreshToken: currentToken }),
      })
    );
    expect(r2.status).toBe(200);
    const cookie2 = extractCookiePair(r2.headers.get("set-cookie"));
    const b2 = (await r2.json()) as {
      data: {
        refreshToken?: string;
        transport: { carrier: string; migration: string };
      };
    };
    expect(b2.data.refreshToken).toBeTruthy();
    expect(b2.data.transport.carrier).toBe("both");
    expect(b2.data.transport.migration).toBe("pending");

    // Grace-window replay of r2's consumed token returns the same successor on 'both' carriers
    const r2Replay = await app.fetch(
      new Request("http://localhost/api/auth/refresh", {
        method: "POST",
        headers: apiHeaders({ Host: CUSTOM_DOMAIN, Origin: SAME_SITE_ORIGIN }),
        body: JSON.stringify({ refreshToken: currentToken }),
      })
    );
    expect(r2Replay.status).toBe(200);
    const b2Replay = (await r2Replay.json()) as {
      data: {
        refreshToken?: string;
        transport: { carrier: string; migration: string };
      };
    };
    expect(b2Replay.data.refreshToken).toBe(b2.data.refreshToken);
    expect(b2Replay.data.transport.carrier).toBe("both");
    expect(b2Replay.data.transport.migration).toBe("pending");
    expect(r2Replay.headers.get("set-cookie")).toBeTruthy();

    // Row 5: cookie + cookie + hostMatch=false -> 403 HOST_MISMATCH, MUST NOT rotate
    const historyBefore = await adminDb
      .select()
      .from(refreshTokenHistory)
      .where(eq(refreshTokenHistory.tenantId, tenantId));

    const r5 = await app.fetch(
      new Request("http://localhost/api/auth/refresh", {
        method: "POST",
        headers: apiHeaders({
          Host: PLATFORM_HOST,
          Origin: SAME_SITE_ORIGIN,
          Cookie: cookie2,
        }),
      })
    );
    expect(r5.status).toBe(403);
    const b5 = (await r5.json()) as { error: { code: string } };
    expect(b5.error.code).toBe("HOST_MISMATCH");

    const historyAfter = await adminDb
      .select()
      .from(refreshTokenHistory)
      .where(eq(refreshTokenHistory.tenantId, tenantId));
    expect(historyAfter.length).toBe(historyBefore.length);

    // Row 4: cookie + cookie + hostMatch=true -> cookie, none, no body refreshToken
    const r4 = await app.fetch(
      new Request("http://localhost/api/auth/refresh", {
        method: "POST",
        headers: apiHeaders({
          Host: CUSTOM_DOMAIN,
          Origin: SAME_SITE_ORIGIN,
          Cookie: cookie2,
        }),
      })
    );
    expect(r4.status).toBe(200);
    const cookie4 = extractCookiePair(r4.headers.get("set-cookie"));
    const b4 = (await r4.json()) as {
      data: {
        refreshToken?: string;
        transport: { carrier: string; migration: string };
      };
    };
    expect(b4.data.refreshToken).toBeUndefined();
    expect(b4.data.transport.carrier).toBe("cookie");
    expect(b4.data.transport.migration).toBe("none");

    // Switch back to body mode -> Row 6: cookie + body + any -> both, pending
    await setTenantTransportState({ tokenTransport: "body" });

    const r6 = await app.fetch(
      new Request("http://localhost/api/auth/refresh", {
        method: "POST",
        headers: apiHeaders({
          Host: CUSTOM_DOMAIN,
          Origin: SAME_SITE_ORIGIN,
          Cookie: cookie4,
        }),
      })
    );
    expect(r6.status).toBe(200);
    expect(r6.headers.get("set-cookie")).toBeTruthy();
    const b6 = (await r6.json()) as {
      data: {
        refreshToken?: string;
        transport: { carrier: string; migration: string };
      };
    };
    expect(b6.data.refreshToken).toBeTruthy();
    expect(b6.data.transport.carrier).toBe("both");
    expect(b6.data.transport.migration).toBe("pending");
  });

  it("7.3 transport-confirm: cookie, body, all failure reasons, and writes nothing", async () => {
    await setTenantTransportState({ tokenTransport: "cookie" });

    const loginRes = await app.fetch(
      new Request("http://localhost/api/auth/login", {
        method: "POST",
        headers: apiHeaders({ Host: CUSTOM_DOMAIN, Origin: SAME_SITE_ORIGIN }),
        body: JSON.stringify({ email: USER_EMAIL, password: USER_PASSWORD }),
      })
    );
    const cookiePair = extractCookiePair(loginRes.headers.get("set-cookie"));

    const historyBefore = await adminDb
      .select()
      .from(refreshTokenHistory)
      .where(eq(refreshTokenHistory.tenantId, tenantId));

    // Successful via cookie
    const okCookie = await app.fetch(
      new Request("http://localhost/api/auth/transport-confirm", {
        method: "POST",
        headers: apiHeaders({
          Host: CUSTOM_DOMAIN,
          Origin: SAME_SITE_ORIGIN,
          Cookie: cookiePair,
        }),
      })
    );
    expect(okCookie.status).toBe(200);
    expect(
      (await okCookie.json()) as {
        data: { transport: { migration: string; carrier: string } };
      }
    ).toMatchObject({
      data: { transport: { migration: "successful", carrier: "cookie" } },
    });

    // host_mismatch via cookie on platform host
    const mismatchCookie = await app.fetch(
      new Request("http://localhost/api/auth/transport-confirm", {
        method: "POST",
        headers: apiHeaders({
          Host: PLATFORM_HOST,
          Origin: SAME_SITE_ORIGIN,
          Cookie: cookiePair,
        }),
      })
    );
    expect(mismatchCookie.status).toBe(200);
    expect(await mismatchCookie.json()).toMatchObject({
      data: { transport: { migration: "failed" }, reason: "host_mismatch" },
    });

    // no_token
    const noTok = await app.fetch(
      new Request("http://localhost/api/auth/transport-confirm", {
        method: "POST",
        headers: apiHeaders({ Host: PLATFORM_HOST }),
      })
    );
    expect(noTok.status).toBe(200);
    expect(await noTok.json()).toMatchObject({
      data: { transport: { migration: "failed" }, reason: "no_token" },
    });

    // invalid_token
    const badTok = await app.fetch(
      new Request("http://localhost/api/auth/transport-confirm", {
        method: "POST",
        headers: apiHeaders({ Host: PLATFORM_HOST }),
        body: JSON.stringify({ refreshToken: "not-a-jwt" }),
      })
    );
    expect(badTok.status).toBe(200);
    expect(await badTok.json()).toMatchObject({
      data: { transport: { migration: "failed" }, reason: "invalid_token" },
    });

    // Successful via body, then logout -> not_current
    await setTenantTransportState({ tokenTransport: "body" });
    const bodyLogin = await app.fetch(
      new Request("http://localhost/api/auth/login", {
        method: "POST",
        headers: apiHeaders({ Host: PLATFORM_HOST }),
        body: JSON.stringify({ email: USER_EMAIL, password: USER_PASSWORD }),
      })
    );
    const bodyToken = (
      (await bodyLogin.json()) as { data: { refreshToken: string } }
    ).data.refreshToken;

    const okBody = await app.fetch(
      new Request("http://localhost/api/auth/transport-confirm", {
        method: "POST",
        headers: apiHeaders({ Host: PLATFORM_HOST }),
        body: JSON.stringify({ refreshToken: bodyToken }),
      })
    );
    expect(okBody.status).toBe(200);
    expect(await okBody.json()).toMatchObject({
      data: { transport: { migration: "successful", carrier: "body" } },
    });

    const historyMid = await adminDb
      .select()
      .from(refreshTokenHistory)
      .where(eq(refreshTokenHistory.tenantId, tenantId));
    // Only the second login added 1 row; confirm added/modified 0 rows
    expect(historyMid.length).toBe(historyBefore.length + 1);

    await app.fetch(
      new Request("http://localhost/api/auth/logout", {
        method: "POST",
        headers: apiHeaders({ Host: PLATFORM_HOST }),
        body: JSON.stringify({ refreshToken: bodyToken }),
      })
    );

    const revokedConfirm = await app.fetch(
      new Request("http://localhost/api/auth/transport-confirm", {
        method: "POST",
        headers: apiHeaders({ Host: PLATFORM_HOST }),
        body: JSON.stringify({ refreshToken: bodyToken }),
      })
    );
    expect(revokedConfirm.status).toBe(200);
    expect(await revokedConfirm.json()).toMatchObject({
      data: { transport: { migration: "failed" }, reason: "not_current" },
    });
  });

  it("7.4 cookie-clear covers all three cases", async () => {
    await setTenantTransportState({ tokenTransport: "cookie" });
    const c1 = await app.fetch(
      new Request("http://localhost/api/auth/cookie-clear", {
        method: "POST",
        headers: apiHeaders({ Host: CUSTOM_DOMAIN }),
      })
    );
    expect(c1.status).toBe(409);
    expect((await c1.json()) as { error: { code: string } }).toMatchObject({
      error: { code: "TRANSPORT_IS_COOKIE" },
    });

    await setTenantTransportState({ tokenTransport: "body" });
    const c2 = await app.fetch(
      new Request("http://localhost/api/auth/cookie-clear", {
        method: "POST",
        headers: apiHeaders({ Host: PLATFORM_HOST }),
      })
    );
    expect(c2.status).toBe(200);
    expect(await c2.json()).toMatchObject({ data: { cleared: false } });
    expect(c2.headers.get("set-cookie")).toBeNull();

    const c3 = await app.fetch(
      new Request("http://localhost/api/auth/cookie-clear", {
        method: "POST",
        headers: apiHeaders({ Host: CUSTOM_DOMAIN }),
      })
    );
    expect(c3.status).toBe(200);
    expect(await c3.json()).toMatchObject({ data: { cleared: true } });
    const clearedHeader = c3.headers.get("set-cookie") ?? "";
    expect(clearedHeader).toContain("sentinel_refresh=;");
    expect(clearedHeader.toLowerCase()).toContain("max-age=0");
    expect(clearedHeader.toLowerCase()).toContain("httponly");
    expect(clearedHeader.toLowerCase()).toContain("samesite=strict");
    expect(clearedHeader.toLowerCase()).not.toContain("domain=");
  });

  it("D9: switching settings choice does not revoke existing sessions", async () => {
    await setTenantTransportState({ tokenTransport: "body" });
    const loginRes = await app.fetch(
      new Request("http://localhost/api/auth/login", {
        method: "POST",
        headers: apiHeaders({ Host: PLATFORM_HOST }),
        body: JSON.stringify({ email: USER_EMAIL, password: USER_PASSWORD }),
      })
    );
    const token = (
      (await loginRes.json()) as { data: { refreshToken: string } }
    ).data.refreshToken;

    await updateTenantSettings(tenantId, { tokenTransport: "cookie" });

    const refreshRes = await app.fetch(
      new Request("http://localhost/api/auth/refresh", {
        method: "POST",
        headers: apiHeaders({ Host: CUSTOM_DOMAIN, Origin: SAME_SITE_ORIGIN }),
        body: JSON.stringify({ refreshToken: token }),
      })
    );
    expect(refreshRes.status).toBe(200);
  });

  it("D1: legacy refresh tokens without a history row are rejected with 401 REFRESH_TOKEN_INVALID", async () => {
    await setTenantTransportState({ tokenTransport: "body" });
    const [legacySession] = await adminDb
      .insert(sessions)
      .values({
        tenantId,
        userId,
        tokenHash: "legacy_hash_" + Date.now(),
        isRevoked: false,
        expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      })
      .returning({ id: sessions.id });

    const legacyRefreshJwt = signRefreshToken({
      sub: userId,
      tenantId,
      sessionId: legacySession.id,
    });

    const res = await app.fetch(
      new Request("http://localhost/api/auth/refresh", {
        method: "POST",
        headers: apiHeaders({ Host: PLATFORM_HOST }),
        body: JSON.stringify({ refreshToken: legacyRefreshJwt }),
      })
    );
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({
      error: { code: "REFRESH_TOKEN_INVALID" },
    });
  });

  it("D3 Row 6 off-host: cookie input in body mode on platform host returns body-only with no Set-Cookie", async () => {
    await setTenantTransportState({ tokenTransport: "cookie" });
    const loginRes = await app.fetch(
      new Request("http://localhost/api/auth/login", {
        method: "POST",
        headers: apiHeaders({ Host: CUSTOM_DOMAIN, Origin: SAME_SITE_ORIGIN }),
        body: JSON.stringify({ email: USER_EMAIL, password: USER_PASSWORD }),
      })
    );
    const cookiePair = extractCookiePair(loginRes.headers.get("set-cookie"));

    await setTenantTransportState({ tokenTransport: "body" });

    const refreshRes = await app.fetch(
      new Request("http://localhost/api/auth/refresh", {
        method: "POST",
        headers: apiHeaders({
          Host: PLATFORM_HOST,
          Origin: SAME_SITE_ORIGIN,
          Cookie: cookiePair,
        }),
      })
    );
    expect(refreshRes.status).toBe(200);
    expect(refreshRes.headers.get("set-cookie")).toBeNull();
    const json = (await refreshRes.json()) as {
      data: {
        refreshToken?: string;
        transport: { carrier: string; migration: string };
      };
    };
    expect(json.data.refreshToken).toBeTruthy();
    expect(json.data.transport.carrier).toBe("body");
    expect(json.data.transport.migration).toBe("none");
  });

  it("Idempotent logout: invalid/expired refresh cookie still clears cookie and returns 200", async () => {
    await setTenantTransportState({ tokenTransport: "cookie" });

    const res = await app.fetch(
      new Request("http://localhost/api/auth/logout", {
        method: "POST",
        headers: apiHeaders({
          Host: CUSTOM_DOMAIN,
          Origin: SAME_SITE_ORIGIN,
          Cookie: "sentinel_refresh=expired.or.invalid.jwt",
        }),
      })
    );
    expect(res.status).toBe(200);
    const cleared = res.headers.get("set-cookie") ?? "";
    expect(cleared).toContain("sentinel_refresh=;");
    expect(cleared.toLowerCase()).toContain("max-age=0");
  });
});
