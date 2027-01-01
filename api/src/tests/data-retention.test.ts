// Retention periods the privacy policy promises.
import { randomUUID } from "crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { adminDb } from "../db/index.js";
import {
  deviceFingerprints,
  otpTokens,
  riskChecks,
  riskLogs,
  sessions,
  tenants,
  tenantSessions,
  users,
} from "../db/schema/index.js";
import { env } from "../config/env.js";
import { redis } from "../lib/redis.js";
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
  it("purges risk checks with the security log", async () => {
    const days = env.RISK_LOG_RETENTION_DAYS;
    const check = (createdAt: Date) => ({
      tenantId,
      userId: "user_1",
      deviceHash: "hash",
      ipAddress: "1.2.3.4",
      status: "no_history",
      signals: [],
      missing: [],
      history: "none",
      createdAt,
    });
    const [old, recent] = await adminDb
      .insert(riskChecks)
      .values([check(ago(days + 1)), check(ago(days - 1))])
      .returning();
    const result = await runDataRetention();
    expect(result.risk_checks).toBeGreaterThanOrEqual(1);
    const left = await ids(
      adminDb.select().from(riskChecks).where(eq(riskChecks.tenantId, tenantId))
    );
    expect(left).toContain(recent.id);
    expect(left).not.toContain(old.id);
  });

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
    const [deadSession, unusedSession, liveSession, legacySession] =
      await adminDb
        .insert(sessions)
        .values([
          {
            tenantId,
            userId,
            tokenHash: randomUUID(),
            expiresAt: ago(40),
            refreshIdleExpiresAt: ago(2),
            refreshAbsoluteExpiresAt: ago(2),
          },
          {
            tenantId,
            userId,
            tokenHash: randomUUID(),
            expiresAt: ago(90),
            refreshIdleExpiresAt: ago(2),
            refreshAbsoluteExpiresAt: ahead(200),
          },
          {
            tenantId,
            userId,
            tokenHash: randomUUID(),
            expiresAt: ago(1),
            refreshIdleExpiresAt: ahead(6),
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
    void [oldLog, oldDevice, deadSession, unusedSession, deadDash, deadOtp];
  });
});

describe("accounts whose email was never confirmed", () => {
  const code = (tenant: string, user: string | null, expiresAt: Date) => ({
    tenantId: tenant,
    userId: user,
    tokenHash: randomUUID(),
    type: "email_verification",
    expiresAt,
  });

  it("deletes a customer's after 14 days, unless a new code is on its way", async () => {
    const seed = async (isVerified: boolean, createdAt: Date) => {
      const adminEmail = `unverified-${randomUUID()}@test.com`;
      emails.push(adminEmail);
      const { tenant } = await seedTenant({ adminEmail, isVerified });
      await adminDb
        .update(tenants)
        .set({ createdAt })
        .where(eq(tenants.id, tenant.id));
      return tenant.id;
    };
    const old = await seed(false, ago(14.01));
    const recent = await seed(false, ago(13.9));
    const confirmed = await seed(true, ago(400));
    const tryingAgain = await seed(false, ago(30));
    await adminDb
      .insert(otpTokens)
      .values([
        code(old, null, ago(0.5)),
        code(tryingAgain, null, ahead(0.01)),
      ]);

    expect((await runDataRetention()).unverified_accounts).toBeGreaterThan(0);

    const left = await ids(adminDb.select({ id: tenants.id }).from(tenants));
    expect(left).not.toContain(old);
    expect(left).toEqual(
      expect.arrayContaining([recent, confirmed, tryingAgain])
    );
  });

  it("deletes a user's after 14 days, and who they were from the log", async () => {
    const user = (isVerified: boolean, createdAt: Date) => ({
      tenantId,
      email: `${randomUUID()}@test.com`,
      isVerified,
      createdAt,
    });
    const [old, recent, confirmed, tryingAgain] = await ids(
      adminDb
        .insert(users)
        .values([
          user(false, ago(14.01)),
          user(false, ago(13.9)),
          user(true, ago(300)),
          user(false, ago(30)),
        ])
        .returning()
    );
    await adminDb
      .insert(otpTokens)
      .values(code(tenantId, tryingAgain, ahead(0.01)));
    const [log] = await adminDb
      .insert(riskLogs)
      .values({
        tenantId,
        userId: old,
        eventType: "login_failed",
        ipAddress: "1.2.3.4",
        userAgent: "Safari",
      })
      .returning();

    expect((await runDataRetention()).unverified_users).toBeGreaterThan(0);

    const left = await ids(
      adminDb
        .select({ id: users.id })
        .from(users)
        .where(eq(users.tenantId, tenantId))
    );
    expect(left).not.toContain(old);
    expect(left).toEqual(
      expect.arrayContaining([recent, confirmed, tryingAgain])
    );
    const [after] = await adminDb
      .select()
      .from(riskLogs)
      .where(eq(riskLogs.id, log.id));
    expect(after).toMatchObject({
      userId: null,
      ipAddress: null,
      userAgent: null,
    });
  });
});

it("forgets where the users of a closed account signed in from", async () => {
  const adminEmail = `closed-${randomUUID()}@test.com`;
  emails.push(adminEmail);
  const { tenant } = await seedTenant({ adminEmail });
  const { email } = await seedUser(tenant.id);
  const known = [
    `known-addresses:${tenant.id}:${email}`,
    `known-addresses:dashboard:${adminEmail}`,
  ];
  for (const key of known) await redis.zadd(key, 1, "1.2.3.4");
  await adminDb
    .update(tenants)
    .set({ closedAt: ago(14.01) })
    .where(eq(tenants.id, tenant.id));
  await runDataRetention();
  expect(await redis.exists(...known)).toBe(0);
});
