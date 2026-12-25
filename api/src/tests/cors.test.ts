import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { and, eq } from "drizzle-orm";
import app from "../index.js";
import { adminDb } from "../db/index.js";
import { env } from "../config/env.js";
import {
  otpTokens,
  refreshTokenHistory,
  tenants,
  users,
} from "../db/schema/index.js";
import {
  encryptPrivateKey,
  generateOtp,
  generateRSAKeyPair,
  generateSecretKey,
} from "../utils/crypto.js";
import { allowedOriginSchema } from "../validators/settings.validator.js";
import {
  cleanupTenants,
  publishableKeyOf,
  withTenantKey,
} from "./utils/seed.js";

vi.mock("../services/email.service.js", () => ({
  sendOtpEmail: vi.fn().mockResolvedValue(undefined),
}));

const TENANT_EMAIL = "cors-phase3@sentineltest.com";
const USER_EMAIL = "cors-user@example.com";
const USER_PASSWORD = "SuperSecure!Password123";
const CUSTOM_DOMAIN = "auth.cors-test.com";
const PLATFORM_HOST = "api.sentinel.local";
const ALLOWED_ORIGIN = "https://app.cors-test.com";
const DISALLOWED_ORIGIN = "https://evil.example.com";

let tenantSecret: string;
let tenantPublishable: string;
let tenantId: string;

function apiHeaders(extra: Record<string, string> = {}) {
  return withTenantKey(
    { "Content-Type": "application/json", ...extra },
    { secret: tenantSecret, publishable: tenantPublishable }
  );
}

beforeAll(async () => {
  await cleanupTenants([TENANT_EMAIL]);

  await app.fetch(
    new Request("http://localhost/tenants/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "CORS Phase 3 Corp",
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
        allowedOrigins: [ALLOWED_ORIGIN],
        tokenTransport: "cookie",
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

  const { rawOtp, otpHash } = generateOtp();
  await adminDb
    .update(otpTokens)
    .set({ tokenHash: otpHash })
    .where(
      and(
        eq(otpTokens.userId, user.id),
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

describe("Phase 3 — CORS & allowedOrigins (Section 7.7)", () => {
  it("preflight OPTIONS returns 204 with exact Section 7.7 + preserved headers for valid origin", async () => {
    const res = await app.fetch(
      new Request("http://localhost/api/auth/refresh", {
        method: "OPTIONS",
        headers: { Origin: ALLOWED_ORIGIN },
      })
    );

    expect(res.status).toBe(204);
    expect(res.headers.get("access-control-allow-origin")).toBe(ALLOWED_ORIGIN);
    expect(res.headers.get("vary")).toBe("Origin");
    expect(res.headers.get("access-control-allow-credentials")).toBe("true");
    expect(res.headers.get("access-control-allow-methods")).toBe(
      "GET, POST, PUT, DELETE, OPTIONS"
    );
    expect(res.headers.get("access-control-allow-headers")).toContain(
      "Authorization, Content-Type, X-User-Token"
    );
    expect(res.headers.get("access-control-allow-headers")).toContain(
      "X-Request-ID"
    );
    expect(res.headers.get("access-control-max-age")).toBe("600");
  });

  it("preflight OPTIONS with invalid or missing Origin omits Access-Control-Allow-Origin", async () => {
    const invalidRes = await app.fetch(
      new Request("http://localhost/api/auth/refresh", {
        method: "OPTIONS",
        headers: { Origin: "https://evil.com/path" },
      })
    );
    expect(invalidRes.status).toBe(204);
    expect(invalidRes.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("disallowed origin gets a readable 403 ORIGIN_NOT_ALLOWED and no rotation", async () => {
    const loginRes = await app.fetch(
      new Request("http://localhost/api/auth/login", {
        method: "POST",
        headers: apiHeaders({ Host: PLATFORM_HOST, Origin: ALLOWED_ORIGIN }),
        body: JSON.stringify({ email: USER_EMAIL, password: USER_PASSWORD }),
      })
    );
    const bodyToken = (
      (await loginRes.json()) as { data: { refreshToken: string } }
    ).data.refreshToken;

    const historyBefore = await adminDb
      .select()
      .from(refreshTokenHistory)
      .where(eq(refreshTokenHistory.tenantId, tenantId));

    const blocked = await app.fetch(
      new Request("http://localhost/api/auth/refresh", {
        method: "POST",
        headers: apiHeaders({
          Host: PLATFORM_HOST,
          Origin: DISALLOWED_ORIGIN,
        }),
        body: JSON.stringify({ refreshToken: bodyToken }),
      })
    );

    expect(blocked.status).toBe(403);
    expect(await blocked.json()).toMatchObject({
      error: { code: "ORIGIN_NOT_ALLOWED" },
    });
    // The page may read why it was refused, and nothing else.
    expect(blocked.headers.get("access-control-allow-origin")).toBe(
      DISALLOWED_ORIGIN
    );
    expect(blocked.headers.get("access-control-allow-credentials")).toBeNull();

    const historyAfter = await adminDb
      .select()
      .from(refreshTokenHistory)
      .where(eq(refreshTokenHistory.tenantId, tenantId));
    expect(historyAfter.length).toBe(historyBefore.length);
  });

  it("sets Access-Control-Allow-Credentials: true iff hostMatch", async () => {
    const onCustomHost = await app.fetch(
      new Request("http://localhost/api/auth/login", {
        method: "POST",
        headers: apiHeaders({ Host: CUSTOM_DOMAIN, Origin: ALLOWED_ORIGIN }),
        body: JSON.stringify({ email: USER_EMAIL, password: USER_PASSWORD }),
      })
    );
    expect(onCustomHost.status).toBe(200);
    expect(onCustomHost.headers.get("access-control-allow-origin")).toBe(
      ALLOWED_ORIGIN
    );
    expect(onCustomHost.headers.get("vary")).toBe("Origin");
    expect(onCustomHost.headers.get("access-control-allow-credentials")).toBe(
      "true"
    );

    const onPlatformHost = await app.fetch(
      new Request("http://localhost/api/auth/login", {
        method: "POST",
        headers: apiHeaders({ Host: PLATFORM_HOST, Origin: ALLOWED_ORIGIN }),
        body: JSON.stringify({ email: USER_EMAIL, password: USER_PASSWORD }),
      })
    );
    expect(onPlatformHost.status).toBe(200);
    expect(onPlatformHost.headers.get("access-control-allow-origin")).toBe(
      ALLOWED_ORIGIN
    );
    expect(onPlatformHost.headers.get("vary")).toBe("Origin");
    expect(
      onPlatformHost.headers.get("access-control-allow-credentials")
    ).toBeNull();
  });

  it("no Origin + sentinel_refresh cookie returns 403 ORIGIN_NOT_ALLOWED without rotating", async () => {
    const loginRes = await app.fetch(
      new Request("http://localhost/api/auth/login", {
        method: "POST",
        headers: apiHeaders({ Host: CUSTOM_DOMAIN, Origin: ALLOWED_ORIGIN }),
        body: JSON.stringify({ email: USER_EMAIL, password: USER_PASSWORD }),
      })
    );
    const cookiePair = loginRes.headers.get("set-cookie")!.split(";")[0];

    const historyBefore = await adminDb
      .select()
      .from(refreshTokenHistory)
      .where(eq(refreshTokenHistory.tenantId, tenantId));

    const res = await app.fetch(
      new Request("http://localhost/api/auth/refresh", {
        method: "POST",
        headers: apiHeaders({ Host: CUSTOM_DOMAIN, Cookie: cookiePair }),
      })
    );

    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({
      error: { code: "ORIGIN_NOT_ALLOWED" },
    });

    const historyAfter = await adminDb
      .select()
      .from(refreshTokenHistory)
      .where(eq(refreshTokenHistory.tenantId, tenantId));
    expect(historyAfter.length).toBe(historyBefore.length);
  });

  it("empty allowedOrigins allows any valid Origin outside production and blocks all in production", async () => {
    await adminDb
      .update(tenants)
      .set({
        settings: {
          riskThreshold: 0.7,
          failOpen: true,
          allowedOrigins: [],
          tokenTransport: "body",
        },
      })
      .where(eq(tenants.id, tenantId));

    const prevEnv = env.NODE_ENV;
    try {
      // Non-production: empty list accepts any valid Origin
      env.NODE_ENV = "test";
      const devRes = await app.fetch(
        new Request("http://localhost/api/auth/login", {
          method: "POST",
          headers: apiHeaders({
            Host: PLATFORM_HOST,
            Origin: "https://any-dev-origin.example.com",
          }),
          body: JSON.stringify({ email: USER_EMAIL, password: USER_PASSWORD }),
        })
      );
      expect(devRes.status).toBe(200);

      // Production: empty list blocks all browser Origins
      env.NODE_ENV = "production";
      const prodRes = await app.fetch(
        new Request("http://localhost/api/auth/login", {
          method: "POST",
          headers: apiHeaders({
            Host: PLATFORM_HOST,
            Origin: "https://any-prod-origin.example.com",
          }),
          body: JSON.stringify({ email: USER_EMAIL, password: USER_PASSWORD }),
        })
      );
      expect(prodRes.status).toBe(403);
      expect(await prodRes.json()).toMatchObject({
        error: { code: "ORIGIN_NOT_ALLOWED" },
      });
    } finally {
      env.NODE_ENV = prevEnv;
      await adminDb
        .update(tenants)
        .set({
          settings: {
            riskThreshold: 0.7,
            failOpen: true,
            allowedOrigins: [ALLOWED_ORIGIN],
            tokenTransport: "cookie",
          },
        })
        .where(eq(tenants.id, tenantId));
    }
  });

  it("allowedOriginSchema enforces https except http for localhost and 127.0.0.1", () => {
    expect(allowedOriginSchema.safeParse("https://App.Acme.com").data).toBe(
      "https://app.acme.com"
    );
    expect(allowedOriginSchema.safeParse("http://localhost:3002").data).toBe(
      "http://localhost:3002"
    );
    expect(allowedOriginSchema.safeParse("http://127.0.0.1:3002").data).toBe(
      "http://127.0.0.1:3002"
    );
    expect(allowedOriginSchema.safeParse("http://app.acme.com").success).toBe(
      false
    );
    expect(allowedOriginSchema.safeParse("https://*.acme.com").success).toBe(
      false
    );
    expect(
      allowedOriginSchema.safeParse("https://app.acme.com/path").success
    ).toBe(false);
  });

  it("preserves CORS headers on error responses after the guard (e.g. 401 wrong password)", async () => {
    const res = await app.fetch(
      new Request("http://localhost/api/auth/login", {
        method: "POST",
        headers: apiHeaders({
          Host: CUSTOM_DOMAIN,
          Origin: ALLOWED_ORIGIN,
        }),
        body: JSON.stringify({
          email: USER_EMAIL,
          password: "WrongPassword!999",
        }),
      })
    );

    expect(res.status).toBe(401);
    expect(res.headers.get("access-control-allow-origin")).toBe(ALLOWED_ORIGIN);
    expect(res.headers.get("access-control-allow-credentials")).toBe("true");
    expect(res.headers.get("vary")).toBe("Origin");
  });

  it("rejects Origin: null with 403 ORIGIN_NOT_ALLOWED and no CORS headers", async () => {
    const res = await app.fetch(
      new Request("http://localhost/api/auth/login", {
        method: "POST",
        headers: apiHeaders({ Host: PLATFORM_HOST, Origin: "null" }),
        body: JSON.stringify({ email: USER_EMAIL, password: USER_PASSWORD }),
      })
    );

    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({
      error: { code: "ORIGIN_NOT_ALLOWED" },
    });
    expect(res.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("matches uppercase Origin against lowercase allowlist and echoes request Origin", async () => {
    const upperOrigin = "https://APP.CORS-TEST.COM";
    const res = await app.fetch(
      new Request("http://localhost/api/auth/login", {
        method: "POST",
        headers: apiHeaders({ Host: PLATFORM_HOST, Origin: upperOrigin }),
        body: JSON.stringify({ email: USER_EMAIL, password: USER_PASSWORD }),
      })
    );

    expect(res.status).toBe(200);
    expect(res.headers.get("access-control-allow-origin")).toBe(upperOrigin);
    expect(res.headers.get("vary")).toBe("Origin");
  });

  it("rejects invalid-origin preflights (null, wildcard, malformed) without ACAO", async () => {
    for (const badOrigin of ["null", "https://*.cors-test.com", "not-a-url"]) {
      const res = await app.fetch(
        new Request("http://localhost/api/auth/refresh", {
          method: "OPTIONS",
          headers: { Origin: badOrigin },
        })
      );
      expect(res.status).toBe(204);
      expect(res.headers.get("access-control-allow-origin")).toBeNull();
    }
  });

  describe("what a developer sees when the setup is wrong", () => {
    const signIn = (key: string, origin: string) =>
      app.fetch(
        new Request("http://localhost/api/auth/providers", {
          headers: { Authorization: `Bearer ${key}`, Origin: origin },
        })
      );
    const LOCAL = "http://localhost:5173";

    it.each([
      ["an address that isn't on the list", () => tenantPublishable, 403],
      ["a mistyped key", () => `${tenantPublishable}x`, 401],
      ["the secret key", () => tenantSecret, 403],
    ])("can read the reason for %s", async (_what, key, status) => {
      const res = await signIn(key(), LOCAL);
      expect(res.status).toBe(status);
      expect(res.headers.get("access-control-allow-origin")).toBe(LOCAL);
      expect(res.headers.get("access-control-allow-credentials")).toBeNull();
      expect(res.headers.get("vary")).toBe("Origin");
    });

    it("says which address to add, and where", async () => {
      const { error } = await (await signIn(tenantPublishable, LOCAL)).json();
      expect(error.code).toBe("ORIGIN_NOT_ALLOWED");
      expect(error.message).toContain(LOCAL);
      expect(error.message).toContain("Allowed origins");
    });

    it("says that the publishable key is wrong", async () => {
      const res = await signIn(`${tenantPublishable}x`, LOCAL);
      expect((await res.json()).error.message).toContain("publishable key");
    });
  });

  it("tells an app where its token verification keys are", async () => {
    const res = await app.fetch(
      new Request("http://localhost/api/auth/providers", {
        headers: apiHeaders({ Origin: ALLOWED_ORIGIN }),
      })
    );
    expect((await res.json()).data.jwksUrl).toBe(
      `${env.API_PUBLIC_URL}/tenants/${tenantId}/.well-known/jwks.json`
    );
  });
});
