// A page on another site can make a browser send requests here with the
// customer's cookie. SameSite=Strict stops that for other websites, but our own
// subdomains (the demo, or a customer's page on one) count as the same site.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { env } from "../config/env.js";
import app from "../index.js";
import { adminDb } from "../db/index.js";
import { tenants, tenantSessions } from "../db/schema/index.js";
import { sha256 } from "../utils/crypto.js";
import { cleanupTenants, seedTenant } from "./utils/seed.js";

const OWNER = "forgery@sentineltest.com";
const DASHBOARD = env.DASHBOARD_ORIGINS[0];
const SUBDOMAIN = "https://demo.sentinelauth.org";

let tenantId: string;

const request = (
  method: string,
  path: string,
  headers: object,
  body?: string
) =>
  app.fetch(
    new Request(`http://localhost/dashboard${path}`, {
      method,
      headers: { Cookie: "dashboard_session=forgery-test", ...headers },
      body,
    })
  );

async function account() {
  const [row] = await adminDb
    .select({
      secretKeyHash: tenants.secretKeyHash,
      settings: tenants.settings,
    })
    .from(tenants)
    .where(eq(tenants.id, tenantId));
  return row;
}

beforeAll(async () => {
  tenantId = (await seedTenant({ adminEmail: OWNER })).tenant.id;
  await adminDb.insert(tenantSessions).values({
    tenantId,
    tokenHash: sha256("forgery-test"),
    expiresAt: new Date(Date.now() + 3_600_000),
  });
});

afterAll(async () => {
  await cleanupTenants([OWNER]);
});

describe("a request another page sends with the customer's cookie", () => {
  // What a page can send without the browser asking us first.
  const simple = { "Content-Type": "text/plain" };

  it.each([
    ["names its origin", { Origin: SUBDOMAIN }],
    ["hides its origin", { Origin: "null" }],
    ["only says it is from a subdomain", { "Sec-Fetch-Site": "same-site" }],
    ["only says it is from elsewhere", { "Sec-Fetch-Site": "cross-site" }],
  ])("changes nothing when it %s", async (_how, from) => {
    const before = await account();
    const headers = { ...simple, ...from };
    const settings = JSON.stringify({ riskThreshold: 1, failOpen: false });

    const answers = [
      await request("POST", "/keys/secret/roll", headers),
      await request("PUT", "/settings", headers, settings),
      await request("POST", "/logout", headers),
    ];
    expect(answers.map((res) => res.status)).toEqual([403, 403, 403]);
    expect(await account()).toEqual(before);
    expect((await request("GET", "/me", {})).status).toBe(200);
  });

  it("works from the dashboard itself, and from a script", async () => {
    const body = JSON.stringify({ riskThreshold: 0.6 });
    for (const headers of [
      { Origin: DASHBOARD, "Sec-Fetch-Site": "same-origin" },
      { "Sec-Fetch-Site": "same-origin" },
      {},
    ]) {
      const res = await request(
        "PUT",
        "/settings",
        { "Content-Type": "application/json", ...headers },
        body
      );
      expect(res.status).toBe(200);
    }
  });
});
