import { afterAll, beforeAll, describe, expect, it } from "vitest";
import app from "../index.js";
import { adminDb } from "../db/index.js";
import { riskLogs, tenantSessions, users } from "../db/schema/index.js";
import { auditLogCsv } from "../services/audit-log-export.service.js";
import { sha256 } from "../utils/crypto.js";
import { cleanupTenants, seedTenant } from "./utils/seed.js";

const ADMIN = "audit-export@sentineltest.com";
const OTHER_ADMIN = "audit-export-other@sentineltest.com";
const SESSION = "audit-export-session";
let tenantId: string;

beforeAll(async () => {
  await cleanupTenants([ADMIN, OTHER_ADMIN]);
  tenantId = (await seedTenant({ adminEmail: ADMIN })).tenant.id;
  const other = (await seedTenant({ adminEmail: OTHER_ADMIN })).tenant.id;
  await adminDb.insert(tenantSessions).values({
    tenantId,
    tokenHash: sha256(SESSION),
    expiresAt: new Date(Date.now() + 60_000),
  });
  const [user] = await adminDb
    .insert(users)
    .values({ tenantId, email: "ann@example.com", isVerified: true })
    .returning({ id: users.id });
  await adminDb.insert(riskLogs).values([
    {
      tenantId,
      userId: user.id,
      eventType: "login_success",
      riskScore: 0.25,
      ipAddress: "203.0.113.7",
      userAgent: 'Browser "quoted", with a comma',
      createdAt: new Date("2027-01-01T10:00:00Z"),
    },
    {
      tenantId,
      eventType: "login_failed",
      userAgent: "=HYPERLINK(1)",
      features: { reason: "wrong_password" } as never,
      createdAt: new Date("2027-01-01T11:00:00Z"),
    },
    { tenantId: other, eventType: "logout" },
  ]);
});
afterAll(() => cleanupTenants([ADMIN, OTHER_ADMIN]));

const get = (query = "", cookie = `dashboard_session=${SESSION}`) =>
  app.fetch(
    new Request(`http://localhost/dashboard/audit-logs/export${query}`, {
      headers: { Cookie: cookie },
    })
  );

describe("the audit log as a CSV file", () => {
  it("holds the customer's own events, the latest first", async () => {
    const res = await get("?eventType=login_success,login_failed");
    const lines = (await res.text()).trimEnd().split("\r\n");

    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/csv");
    expect(res.headers.get("content-disposition")).toContain("attachment");
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(lines[0]).toBe(
      "time,event,user_email,risk_score,mfa,ip_address,latitude,longitude,user_agent,details,id"
    );
    expect(lines).toHaveLength(3);
    expect(lines[1]).toContain("2027-01-01T11:00:00.000Z,login_failed,");
    expect(lines[1]).toContain('"{""reason"":""wrong_password""}"');
    expect(lines[2]).toContain(
      '2027-01-01T10:00:00.000Z,login_success,ann@example.com,0.25,false,203.0.113.7,,,"Browser ""quoted"", with a comma"'
    );
  });

  it("holds no cell that a spreadsheet would run as a formula", async () => {
    const text = await (await get("?eventType=login_failed")).text();
    expect(text).toContain(",'=HYPERLINK(1),");
  });

  it("follows the filters, and refuses wrong ones", async () => {
    const text = await (await get("?user=ann&minRisk=0.2")).text();
    expect(text.trimEnd().split("\r\n")).toHaveLength(2);
    expect((await get("?minRisk=5")).status).toBe(400);
    // The dashboard sends every type of a group at once.
    const many = Array.from({ length: 40 }, (_, i) => `type_${i}`).join(",");
    expect((await get(`?eventType=${many}`)).status).toBe(200);
  });

  it("needs a session, and leaves a note in the log", async () => {
    expect((await get("", "")).status).toBe(401);
    const text = await (await get()).text();
    expect(text).toContain("tenant_audit_exported");
  });

  it("reads in parts without losing or repeating rows, up to a maximum", async () => {
    const same = new Date("2026-06-01T00:00:00Z");
    await adminDb.insert(riskLogs).values(
      Array.from({ length: 25 }, () => ({
        tenantId,
        eventType: "logout",
        createdAt: same,
      }))
    );
    const read = async (maxRows: number) => {
      let text = "";
      const filters = { eventType: ["logout"] };
      for await (const part of auditLogCsv(tenantId, filters, {
        batch: 10,
        maxRows,
      }))
        text += part;
      return text.trimEnd().split("\r\n").slice(1);
    };
    expect(new Set(await read(100)).size).toBe(25);
    expect(await read(15)).toHaveLength(15);
  });
});
