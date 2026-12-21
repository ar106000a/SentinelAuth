// JWKS: a backend can verify access tokens from the tenant's published key
// set, picking the key by the token's `kid`, and follows signing-key rotation.
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createPublicKey, randomUUID } from "crypto";
import jwt from "jsonwebtoken";
import { eq } from "drizzle-orm";
import app from "../index.js";
import { adminDb } from "../db/index.js";
import { tenants, users } from "../db/schema/index.js";
import { cleanupTenants, seedTenant } from "./utils/seed.js";
import { hashPassword } from "../utils/crypto.js";

const TENANT_EMAIL = "jwks-test@sentineltest.com";
const UNVERIFIED_EMAIL = "jwks-unverified@sentineltest.com";
const TENANT_PASSWORD = "SuperSecure!Password123";
const USER_EMAIL = "jwks-user@sentineltest.com";
const USER_PASSWORD = "User!Password12345";

let tenantId: string;
let secretKey: string;
let sessionCookie: string;

interface Jwk {
  kty: string;
  n: string;
  e: string;
  alg: string;
  use: string;
  kid: string;
  [extra: string]: unknown;
}

async function fetchJwks(id = tenantId) {
  return app.fetch(
    new Request(`http://localhost/tenants/${id}/.well-known/jwks.json`)
  );
}

async function jwks(): Promise<Jwk[]> {
  const res = await fetchJwks();
  expect(res.status).toBe(200);
  return ((await res.json()) as { keys: Jwk[] }).keys;
}

/** A real sign-in from a server, returning the access token. */
async function login(): Promise<string> {
  const res = await app.fetch(
    new Request("http://localhost/api/auth/login", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${secretKey}`,
      },
      body: JSON.stringify({ email: USER_EMAIL, password: USER_PASSWORD }),
    })
  );
  expect(res.status).toBe(200);
  const body = (await res.json()) as { data: { accessToken: string } };
  expect(body.data.accessToken).toBeTruthy();
  return body.data.accessToken;
}

/** What a backend does: find the key by kid, then verify RS256 + issuer. */
function verifyWithJwks(token: string, keys: Jwk[]) {
  const { header } = jwt.decode(token, { complete: true })!;
  const jwk = keys.find((k) => k.kid === header.kid);
  if (!jwk) throw new Error(`no key for kid ${header.kid}`);
  const key = createPublicKey({ key: jwk, format: "jwk" });
  return jwt.verify(token, key, {
    algorithms: ["RS256"],
    issuer: "sentinelauth",
  }) as jwt.JwtPayload;
}

beforeAll(async () => {
  await cleanupTenants([TENANT_EMAIL, UNVERIFIED_EMAIL]);
  const seeded = await seedTenant({ adminEmail: TENANT_EMAIL });
  tenantId = seeded.tenant.id;
  secretKey = seeded.rawSecret;
  await adminDb
    .update(tenants)
    .set({ passwordHash: await hashPassword(TENANT_PASSWORD) })
    .where(eq(tenants.id, tenantId));
  await adminDb.insert(users).values({
    tenantId,
    email: USER_EMAIL,
    passwordHash: await hashPassword(USER_PASSWORD),
    isVerified: true,
  });
  await seedTenant({ adminEmail: UNVERIFIED_EMAIL, isVerified: false });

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
});

afterAll(async () => {
  await cleanupTenants([TENANT_EMAIL, UNVERIFIED_EMAIL]);
});

describe("GET /tenants/:id/.well-known/jwks.json", () => {
  it("publishes one public RS256 signing key, cacheable, with no private parts", async () => {
    const res = await fetchJwks();
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("application/json");
    expect(res.headers.get("cache-control")).toBe("public, max-age=300");
    const { keys } = (await res.json()) as { keys: Jwk[] };
    expect(keys).toHaveLength(1);
    expect(keys[0]).toMatchObject({ kty: "RSA", alg: "RS256", use: "sig" });
    expect(keys[0].kid).toMatch(/^[\w-]{43}$/);
    for (const privatePart of ["d", "p", "q", "dp", "dq", "qi"]) {
      expect(keys[0]).not.toHaveProperty(privatePart);
    }
  });

  it("is the same key as the PEM public key", async () => {
    const [jwk] = await jwks();
    const [t] = await adminDb
      .select({ publicKey: tenants.publicKey })
      .from(tenants)
      .where(eq(tenants.id, tenantId));
    const fromPem = createPublicKey(t.publicKey).export({ format: "jwk" });
    expect({ n: jwk.n, e: jwk.e }).toEqual({ n: fromPem.n, e: fromPem.e });
  });

  it("answers 404 for unknown, malformed and unverified tenants alike", async () => {
    const [unverified] = await adminDb
      .select({ id: tenants.id })
      .from(tenants)
      .where(eq(tenants.adminEmail, UNVERIFIED_EMAIL));
    for (const id of [randomUUID(), "not-a-uuid", unverified.id]) {
      const res = await fetchJwks(id);
      expect(res.status).toBe(404);
    }
  });
});

describe("verifying access tokens with the JWKS", () => {
  it("a token from a real sign-in carries the kid and verifies against the key set", async () => {
    const token = await login();
    const keys = await jwks();
    expect(jwt.decode(token, { complete: true })!.header.kid).toBe(keys[0].kid);
    const payload = verifyWithJwks(token, keys);
    expect(payload.tenantId).toBe(tenantId);
    expect(payload.email).toBe(USER_EMAIL);
  });

  it("follows a signing-key rotation: new kid, old tokens no longer verify", async () => {
    const oldToken = await login();
    const [oldKey] = await jwks();

    const rotate = await app.fetch(
      new Request("http://localhost/dashboard/keys/signing/rotate", {
        method: "POST",
        headers: { Cookie: sessionCookie },
      })
    );
    expect(rotate.status).toBe(200);

    const keys = await jwks();
    expect(keys).toHaveLength(1);
    expect(keys[0].kid).not.toBe(oldKey.kid);
    expect(() => verifyWithJwks(oldToken, keys)).toThrow(/no key for kid/);

    const newToken = await login();
    expect(verifyWithJwks(newToken, keys).email).toBe(USER_EMAIL);
  });
});

describe("dashboard", () => {
  it("GET /dashboard/keys includes the JWKS URL", async () => {
    const res = await app.fetch(
      new Request("http://localhost/dashboard/keys", {
        headers: { Cookie: sessionCookie },
      })
    );
    const body = (await res.json()) as { data: { jwksUrl: string } };
    expect(body.data.jwksUrl).toBe(
      `http://localhost:3000/tenants/${tenantId}/.well-known/jwks.json`
    );
  });
});
