// Publishable/secret key split: which key works from where, the legacy
// window for pre-split tenants, and the three separate key actions.
import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { randomBytes } from "crypto";
import app from "../index.js";
import { adminDb } from "../db/index.js";
import { tenants, sessions, riskLogs } from "../db/schema/index.js";
import { and, eq } from "drizzle-orm";
import { cleanupTenants, seedUser } from "./utils/seed.js";
import { hashToken } from "../utils/jwt.js";
import {
  encryptPrivateKey,
  generateRSAKeyPair,
  sha256,
} from "../utils/crypto.js";
import type { ApiSuccessResponse } from "@sentinelauth/types";

const TENANT_EMAIL = "key-rotation-test@sentineltest.com";
const TENANT_PASSWORD = "SuperSecure!Password123";
const ORIGIN = "https://app.key-test.com";
let sessionCookie: string;
let tenantId: string;
let publishableKey: string;
let secretKey: string;

interface Keys {
  publishableKey: string;
  publicKey: string;
  previousPublishableKeyExpiresAt: string | null;
  previousSecretKeyExpiresAt: string | null;
  legacyKeysUntil: string | null;
  legacyBrowserUseAt: string | null;
}

beforeAll(async () => {
  await cleanupTenants([TENANT_EMAIL]);
  await app.fetch(
    new Request("http://localhost/tenants/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Key Rotation Corp",
        adminEmail: TENANT_EMAIL,
        password: TENANT_PASSWORD,
      }),
    })
  );
  // What email verification does: verified, with a real signing key pair.
  const { publicKey, privateKey } = await generateRSAKeyPair();
  const [t] = await adminDb
    .update(tenants)
    .set({
      isVerified: true,
      publicKey,
      privateKeyEncrypted: encryptPrivateKey(privateKey),
    })
    .where(eq(tenants.adminEmail, TENANT_EMAIL))
    .returning({ id: tenants.id });
  tenantId = t.id;

  const res = await app.fetch(
    new Request("http://localhost/dashboard/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        adminEmail: TENANT_EMAIL,
        password: TENANT_PASSWORD,
      }),
    })
  );
  sessionCookie = res.headers.get("set-cookie")!.split(";")[0];

  // Start from known keys: roll the secret to learn it, read the publishable.
  secretKey = (await dashboardPost("/keys/secret/roll")).secretKey as string;
  publishableKey = (await getKeys()).publishableKey;
});

afterAll(async () => {
  await cleanupTenants([TENANT_EMAIL]);
});

beforeEach(async () => {
  // Each test starts outside the legacy window with no overlapping keys.
  await adminDb
    .update(tenants)
    .set({
      legacyKeysUntil: null,
      legacyBrowserUseAt: null,
      previousSecretKeyHash: null,
      previousSecretKeyExpiresAt: null,
      previousPublishableKey: null,
      previousPublishableKeyExpiresAt: null,
    })
    .where(eq(tenants.id, tenantId));
});

async function dashboardPost(path: string, cookie = sessionCookie) {
  const res = await app.fetch(
    new Request(`http://localhost/dashboard${path}`, {
      method: "POST",
      headers: { Cookie: cookie },
    })
  );
  expect(res.status).toBe(200);
  return ((await res.json()) as ApiSuccessResponse<Record<string, unknown>>)
    .data;
}

async function getKeys(): Promise<Keys> {
  const res = await app.fetch(
    new Request("http://localhost/dashboard/keys", {
      headers: { Cookie: sessionCookie },
    })
  );
  expect(res.status).toBe(200);
  return ((await res.json()) as ApiSuccessResponse<Keys>).data;
}

/** A cheap tenant-authenticated call: from a browser when origin is set. */
function apiCall(key: string, origin?: string) {
  return app.fetch(
    new Request("http://localhost/api/auth/cookie-clear", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${key}`,
        ...(origin ? { Origin: origin } : {}),
      },
    })
  );
}

async function errorCode(res: Response) {
  return ((await res.json()) as { error?: { code?: string } }).error?.code;
}

async function auditCount(eventType: string) {
  const rows = await adminDb
    .select({ id: riskLogs.id })
    .from(riskLogs)
    .where(
      and(eq(riskLogs.tenantId, tenantId), eq(riskLogs.eventType, eventType))
    );
  return rows.length;
}

describe("key types", () => {
  it("issues a pk_ publishable key and an sk_ secret key", () => {
    expect(publishableKey).toMatch(/^pk_[0-9a-f]{48}$/);
    expect(secretKey).toMatch(/^sk_[0-9a-f]{64}$/);
  });

  it("accepts the publishable key from a browser", async () => {
    expect((await apiCall(publishableKey, ORIGIN)).status).toBe(200);
  });

  it("refuses the publishable key from a server (no Origin)", async () => {
    const res = await apiCall(publishableKey);
    expect(res.status).toBe(403);
    expect(await errorCode(res)).toBe("PUBLISHABLE_KEY_SERVER_USE");
  });

  it("accepts the secret key from a server", async () => {
    expect((await apiCall(secretKey)).status).toBe(200);
  });

  it("refuses the secret key from a browser outside the legacy window", async () => {
    const res = await apiCall(secretKey, ORIGIN);
    expect(res.status).toBe(403);
    expect(await errorCode(res)).toBe("SECRET_KEY_IN_BROWSER");
  });

  it("rejects unknown keys of either type", async () => {
    expect((await apiCall(`pk_${"0".repeat(48)}`, ORIGIN)).status).toBe(401);
    expect((await apiCall(`sk_${"0".repeat(64)}`)).status).toBe(401);
  });
});

describe("legacy window for tenants created before the split", () => {
  it("accepts a secret key from a browser with a warning, and records it", async () => {
    await adminDb
      .update(tenants)
      .set({ legacyKeysUntil: new Date(Date.now() + 86_400_000) })
      .where(eq(tenants.id, tenantId));

    const res = await apiCall(secretKey, ORIGIN);

    expect(res.status).toBe(200);
    expect(res.headers.get("X-SentinelAuth-Warning")).toContain(
      "publishable key"
    );
    expect((await getKeys()).legacyBrowserUseAt).not.toBeNull();
  });

  it("refuses it again once the window has passed", async () => {
    await adminDb
      .update(tenants)
      .set({ legacyKeysUntil: new Date(Date.now() - 1000) })
      .where(eq(tenants.id, tenantId));

    expect((await apiCall(secretKey, ORIGIN)).status).toBe(403);
    expect((await getKeys()).legacyKeysUntil).toBeNull();
  });

  it("treats a pre-split key (no prefix) as a secret key", async () => {
    const legacy = randomBytes(32).toString("hex");
    await adminDb
      .update(tenants)
      .set({ secretKeyHash: sha256(legacy) })
      .where(eq(tenants.id, tenantId));
    try {
      expect((await apiCall(legacy)).status).toBe(200);
      expect((await apiCall(legacy, ORIGIN)).status).toBe(403);
    } finally {
      await adminDb
        .update(tenants)
        .set({ secretKeyHash: sha256(secretKey) })
        .where(eq(tenants.id, tenantId));
    }
  });
});

describe("GET /dashboard/keys", () => {
  it("returns the public keys and never a secret", async () => {
    const keys = await getKeys();

    expect(keys.publishableKey).toBe(publishableKey);
    expect(keys.publicKey).toContain("BEGIN PUBLIC KEY");
    expect(JSON.stringify(keys)).not.toContain("sk_");
  });

  it("requires a dashboard session", async () => {
    const res = await app.fetch(new Request("http://localhost/dashboard/keys"));
    expect(res.status).toBe(401);
  });
});

describe("rolling the secret key", () => {
  it("issues a new key, keeps the old one for 24 hours, signs no one out", async () => {
    const user = await seedUser(tenantId);
    await adminDb.insert(sessions).values({
      tenantId,
      userId: user.id,
      tokenHash: hashToken(`roll-secret-${user.id}`),
      expiresAt: new Date(Date.now() + 86_400_000),
    });
    const before = await auditCount("secret_key_rolled");
    const old = secretKey;

    const data = await dashboardPost("/keys/secret/roll");
    secretKey = data.secretKey as string;

    expect(secretKey).toMatch(/^sk_/);
    expect(secretKey).not.toBe(old);
    const grace = new Date(data.previousKeyExpiresAt as string).getTime();
    expect(grace - Date.now()).toBeGreaterThan(23 * 3_600_000);
    expect((await apiCall(secretKey)).status).toBe(200);
    expect((await apiCall(old)).status).toBe(200);
    const live = await adminDb
      .select({ id: sessions.id })
      .from(sessions)
      .where(and(eq(sessions.userId, user.id), eq(sessions.isRevoked, false)));
    expect(live).toHaveLength(1);
    expect(await auditCount("secret_key_rolled")).toBe(before + 1);

    // After the overlap the old key stops working.
    await adminDb
      .update(tenants)
      .set({ previousSecretKeyExpiresAt: new Date(Date.now() - 1000) })
      .where(eq(tenants.id, tenantId));
    expect((await apiCall(old)).status).toBe(401);
  });
});

describe("turning the old secret key off early", () => {
  it("stops a key that leaked at once, and keeps the new one", async () => {
    const leaked = secretKey;
    secretKey = (await dashboardPost("/keys/secret/roll")).secretKey as string;
    expect((await apiCall(leaked)).status).toBe(200);

    await dashboardPost("/keys/secret/revoke-previous");

    expect((await apiCall(leaked)).status).toBe(401);
    expect((await apiCall(secretKey)).status).toBe(200);
    expect((await getKeys()).previousSecretKeyExpiresAt).toBeNull();
    expect(await auditCount("previous_secret_key_revoked")).toBe(1);
  });

  it("does nothing when there is no old key", async () => {
    await dashboardPost("/keys/secret/revoke-previous");
    expect((await apiCall(secretKey)).status).toBe(200);
    expect(await auditCount("previous_secret_key_revoked")).toBe(1);
  });
});

describe("rolling the publishable key", () => {
  it("issues a new key and keeps the old one for 24 hours", async () => {
    const old = publishableKey;

    const data = await dashboardPost("/keys/publishable/roll");
    publishableKey = data.publishableKey as string;

    expect(publishableKey).toMatch(/^pk_/);
    expect(publishableKey).not.toBe(old);
    expect((await apiCall(publishableKey, ORIGIN)).status).toBe(200);
    expect((await apiCall(old, ORIGIN)).status).toBe(200);
    expect((await getKeys()).previousPublishableKeyExpiresAt).not.toBeNull();
    expect(await auditCount("publishable_key_rolled")).toBeGreaterThan(0);

    await adminDb
      .update(tenants)
      .set({ previousPublishableKeyExpiresAt: new Date(Date.now() - 1000) })
      .where(eq(tenants.id, tenantId));
    expect((await apiCall(old, ORIGIN)).status).toBe(401);
  });
});

describe("rotating the signing key", () => {
  it("replaces the token key pair, revokes every session, keeps API keys", async () => {
    const user = await seedUser(tenantId);
    await adminDb.insert(sessions).values({
      tenantId,
      userId: user.id,
      tokenHash: hashToken(`rotate-signing-${user.id}`),
      expiresAt: new Date(Date.now() + 86_400_000),
    });
    const oldPublic = (await getKeys()).publicKey;

    const data = await dashboardPost("/keys/signing/rotate");

    expect(data.publicKey).not.toBe(oldPublic);
    expect(data.revokedSessions).toBeGreaterThan(0);
    const live = await adminDb
      .select({ id: sessions.id })
      .from(sessions)
      .where(
        and(eq(sessions.tenantId, tenantId), eq(sessions.isRevoked, false))
      );
    expect(live).toHaveLength(0);
    expect((await apiCall(secretKey)).status).toBe(200);
    expect((await apiCall(publishableKey, ORIGIN)).status).toBe(200);
    expect(await auditCount("signing_key_rotated")).toBe(1);
  });
});

describe("creating signing keys", () => {
  it("leaves the server free for other requests meanwhile", async () => {
    const order: string[] = [];
    setImmediate(() => order.push("another request"));
    await generateRSAKeyPair();
    order.push("keys");

    expect(order).toEqual(["another request", "keys"]);
  });
});
