// How much a stranger may send. Without a limit, a few huge requests fill the
// server's memory, and long values end up in the database.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, desc, eq } from "drizzle-orm";
import app from "../index.js";
import { adminDb } from "../db/index.js";
import { riskLogs } from "../db/schema/index.js";
import { cleanupTenants, seedTenant } from "./utils/seed.js";

const OWNER = "request-size@sentineltest.com";
const KB = 1024;
let tenantId: string;
let secretKey: string;

const post = (path: string, body: BodyInit, headers: object = {}) =>
  app.fetch(
    new Request(`http://localhost${path}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${secretKey}`,
        ...headers,
      },
      body,
      duplex: "half",
    } as RequestInit)
  );

const sized = (bytes: number) => JSON.stringify({ email: "x".repeat(bytes) });

beforeAll(async () => {
  const seeded = await seedTenant({ adminEmail: OWNER });
  tenantId = seeded.tenant.id;
  secretKey = seeded.rawSecret;
});

afterAll(async () => {
  await cleanupTenants([OWNER]);
});

describe("the size of a request", () => {
  it.each(["/api/auth/login", "/tenants/register", "/dashboard/login"])(
    "is at most 64 KB: %s",
    async (path) => {
      const body = sized(64 * KB);
      const res = await post(path, body, {
        "Content-Length": String(body.length),
      });
      expect(res.status).toBe(413);
      expect(await res.json()).toMatchObject({
        success: false,
        error: { code: "PAYLOAD_TOO_LARGE" },
      });
    }
  );

  it("is also limited when the sender doesn't say how much is coming", async () => {
    let sent = 0;
    const endless = new ReadableStream({
      pull(controller) {
        sent += 16 * KB;
        if (sent > 10 * KB * KB) return controller.close();
        controller.enqueue(new Uint8Array(16 * KB).fill(32));
      },
    });
    const res = await post("/tenants/register", endless);

    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(sent).toBeLessThan(200 * KB);
  });

  it("may be larger for payment events, which carry whole invoices", async () => {
    const send = (bytes: number) => {
      const body = sized(bytes);
      return post("/webhooks/paddle", body, {
        "Content-Length": String(body.length),
      });
    };
    // Refused for its missing signature, not for its size.
    expect((await send(500 * KB)).status).toBe(401);
    expect((await send(1024 * KB)).status).toBe(413);
  });
});

describe("the length of a value", () => {
  const email = "someone@example.com";
  const long = "a".repeat(5000);

  it.each([
    ["a login password", "/api/auth/login", { email, password: long }],
    [
      "a browser fingerprint",
      "/api/auth/login",
      { email, password: "x", fingerprint: long },
    ],
    [
      "a dashboard password",
      "/dashboard/login",
      { adminEmail: email, password: long },
    ],
    [
      "an email",
      "/api/auth/forgot-password",
      { email: `${"a".repeat(300)}@example.com` },
    ],
    ["something that is no email", "/api/auth/forgot-password", { email: "x" }],
  ])("is limited: %s", async (_what, path, body) => {
    expect((await post(path, JSON.stringify(body))).status).toBe(400);
  });

  it("is cut for the browser's name, which every sign-in stores", async () => {
    const body = JSON.stringify({ email, password: "WrongPassword!1" });
    const userAgent = `Mozilla/5.0 ${long}`;
    await post("/api/auth/login", body, { "User-Agent": userAgent });

    const [logged] = await adminDb
      .select({ userAgent: riskLogs.userAgent })
      .from(riskLogs)
      .where(
        and(
          eq(riskLogs.tenantId, tenantId),
          eq(riskLogs.eventType, "login_failed")
        )
      )
      .orderBy(desc(riskLogs.createdAt))
      .limit(1);
    expect(logged.userAgent).toBe(userAgent.slice(0, 512));
  });
});

describe("an email typed with a space after it", () => {
  it("is the same email, as phones add one when they fill it in", async () => {
    const res = await post(
      "/api/auth/forgot-password",
      JSON.stringify({ email: " Someone@Example.com " })
    );
    expect(res.status).toBe(200);
    const login = await post(
      "/api/auth/login",
      JSON.stringify({ email: " Someone@Example.com ", password: "x" })
    );
    expect(login.status).toBe(401);
  });
});
