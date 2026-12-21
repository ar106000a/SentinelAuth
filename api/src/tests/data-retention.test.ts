// Retention periods the privacy policy promises.
import { randomUUID } from "crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { adminDb } from "../db/index.js";
import {
  deviceFingerprints,
  otpTokens,
  riskLogs,
  sessions,
  tenantSessions,
} from "../db/schema/index.js";
import { env } from "../config/env.js";
import { runDataRetention } from "../services/data-retention.service.js";
import { cleanupTenants, seedTenant, seedUser } from "./utils/seed.js";

const DAY = 24 * 60 * 60 * 1000;
const ago = (days: number) => new Date(Date.now() - days * DAY);
const ahead = (days: number) => new Date(Date.now() + days * DAY);
const emails: string[] = [];
let tenantId: string;
let userId: string;

beforeAll(async () => {
  const email = `retention-${randomUUID()}@test.com`;
  emails.push(email);
  const { tenant } = await seedTenant({ adminEmail: email });
  tenantId = tenant.id;
  userId = (await seedUser(tenantId)).id;
});

afterAll(() => cleanupTenants(emails));

async function ids<T extends { id: string }>(rows: Promise<T[]>) {
  return (await rows).map((r) => r.id);
}

describe("data retention", () => {
  it("purges only what is past its retention period", async () => {
    const days = env.RISK_LOG_RETENTION_DAYS;
    const [oldLog, newLog] = await adminDb
      .insert(riskLogs)
      .values([
        {
          tenantId,
          userId,
          eventType: "login_success",
          ipAddress: "1.2.3.4",
          createdAt: ago(days + 1),
        },
        {
          tenantId,
          userId,
          eventType: "login_success",
          ipAddress: "1.2.3.4",
          createdAt: ago(days - 1),
        },
      ])
      .returning();
    const [oldDevice, newDevice] = await adminDb
      .insert(deviceFingerprints)
      .values([
        { tenantId, userId, fingerprintHash: "old", lastSeenAt: ago(days + 1) },
        { tenantId, userId, fingerprintHash: "new", lastSeenAt: ago(1) },
      ])
      .returning();
    const [deadSession, liveSession, legacySession] = await adminDb
      .insert(sessions)
      .values([
        {
          tenantId,
          userId,
          tokenHash: randomUUID(),
          expiresAt: ago(40),
          refreshAbsoluteExpiresAt: ago(2),
        },
        {
          tenantId,
          userId,
          tokenHash: randomUUID(),
          expiresAt: ago(1),
          refreshAbsoluteExpiresAt: ahead(20),
        },
        { tenantId, userId, tokenHash: randomUUID(), expiresAt: ahead(1) },
      ])
      .returning();
    const [deadDash, liveDash] = await adminDb
      .insert(tenantSessions)
      .values([
        { tenantId, tokenHash: randomUUID(), expiresAt: ago(0.01) },
        { tenantId, tokenHash: randomUUID(), expiresAt: ahead(1) },
      ])
      .returning();
    const [deadOtp, recentOtp] = await adminDb
      .insert(otpTokens)
      .values([
        {
          tenantId,
          userId,
          tokenHash: randomUUID(),
          type: "email_verify",
          expiresAt: ago(2),
        },
        {
          tenantId,
          userId,
          tokenHash: randomUUID(),
          type: "email_verify",
          expiresAt: ago(0.5),
        },
      ])
      .returning();

    await runDataRetention();

    expect(
      await ids(
        adminDb
          .select({ id: riskLogs.id })
          .from(riskLogs)
          .where(eq(riskLogs.tenantId, tenantId))
      )
    ).toEqual([newLog.id]);
    expect(
      await ids(
        adminDb
          .select({ id: deviceFingerprints.id })
          .from(deviceFingerprints)
          .where(eq(deviceFingerprints.tenantId, tenantId))
      )
    ).toEqual([newDevice.id]);
    expect(
      (
        await ids(
          adminDb
            .select({ id: sessions.id })
            .from(sessions)
            .where(eq(sessions.tenantId, tenantId))
        )
      ).sort()
    ).toEqual([liveSession.id, legacySession.id].sort());
    expect(
      await ids(
        adminDb
          .select({ id: tenantSessions.id })
          .from(tenantSessions)
          .where(eq(tenantSessions.tenantId, tenantId))
      )
    ).toEqual([liveDash.id]);
    expect(
      await ids(
        adminDb
          .select({ id: otpTokens.id })
          .from(otpTokens)
          .where(eq(otpTokens.tenantId, tenantId))
      )
    ).toEqual([recentOtp.id]);
    void [oldLog, oldDevice, deadSession, deadDash, deadOtp];
  });
});
