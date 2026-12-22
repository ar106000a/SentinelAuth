// Plans, metering and limits, before and after BETA_ENDS_AT.
import fs from "fs";
import path from "path";
import { randomUUID } from "crypto";
import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { eq, inArray, isNull, sql } from "drizzle-orm";

const mail = vi.hoisted(() => ({
  sendOtpEmail: vi.fn(),
  sendGoogleLinkedEmail: vi.fn(),
  sendBetaEndEmail: vi.fn(),
  sendLimitWarningEmail: vi.fn(),
}));
vi.mock("../services/email.service.js", () => mail);

import { env } from "../config/env.js";
import { FOUNDING_APPS, PLANS } from "../config/plans.js";
import { adminDb } from "../db/index.js";
import {
  tenants,
  tenantUsage,
  usageActiveUsers,
  users,
} from "../db/schema/index.js";
import {
  getBillingOverview,
  getUsage,
  isEnforced,
  startTenantPlan,
  usageMonth,
} from "../services/billing.service.js";
import {
  sendBetaEndNotices,
  sendLimitWarnings,
} from "../services/billing-notices.service.js";
import {
  assertSignupsOpen,
  recordActiveUser,
  sendCounted,
} from "../services/metering.service.js";
import { setCustomDomain } from "../services/domain.service.js";
import { updateTenantSettings } from "../services/tenant-settings.service.js";
import { gdprDeleteUser } from "../services/user-management.service.js";
import { registerUser, userForgotPassword } from "../services/user.service.js";
import { cleanupTenants, seedTenant, seedUser } from "./utils/seed.js";

const DAY = 24 * 60 * 60 * 1000;
const PASSWORD = "Str0ng-Unique-Pass!42";
const inDays = (n: number) => new Date(Date.now() + n * DAY);
const emails: string[] = [];
const newEmail = () => `u-${randomUUID()}@test.com`;

async function makeTenant(values: Partial<typeof tenants.$inferInsert> = {}) {
  const adminEmail = `billing-${randomUUID()}@test.com`;
  emails.push(adminEmail);
  const { tenant } = await seedTenant({ adminEmail });
  if (Object.keys(values).length > 0) {
    await adminDb.update(tenants).set(values).where(eq(tenants.id, tenant.id));
  }
  return tenant.id;
}

/** A tenant whose limits have started. */
const limited = (values: Partial<typeof tenants.$inferInsert> = {}) =>
  makeTenant({ limitsStartAt: inDays(-1), ...values });

async function setUsage(
  tenantId: string,
  values: { emails?: number; activeUsers?: number }
) {
  await adminDb
    .insert(tenantUsage)
    .values({ tenantId, month: usageMonth(), ...values })
    .onConflictDoUpdate({
      target: [tenantUsage.tenantId, tenantUsage.month],
      set: values,
    });
}

const tenantRow = async (id: string) =>
  (await adminDb.select().from(tenants).where(eq(tenants.id, id)))[0];

beforeEach(() => {
  vi.clearAllMocks();
  Object.values(mail).forEach((m) => m.mockResolvedValue(undefined));
  env.BETA_ENDS_AT = inDays(-2);
});
afterEach(() => {
  env.BETA_ENDS_AT = undefined;
});
afterAll(() => cleanupTenants(emails));

describe("during the beta", () => {
  beforeEach(() => {
    env.BETA_ENDS_AT = undefined;
  });

  it("counts usage but limits nothing", async () => {
    const id = await makeTenant({ limitsStartAt: inDays(-1) });
    await setUsage(id, { emails: 50_000, activeUsers: 50_000 });

    await registerUser({ tenantId: id, email: newEmail(), password: PASSWORD });

    expect(mail.sendOtpEmail).toHaveBeenCalledTimes(1);
    expect((await getUsage(id)).emails).toBe(50_001);
    const overview = await getBillingOverview(id);
    expect(overview).toMatchObject({ phase: "beta", signupsPaused: false });
  });

  it("leaves Pro features open and sends no notices", async () => {
    const id = await makeTenant();
    const domain = `auth.${randomUUID()}.com`;
    expect((await setCustomDomain(id, domain)).domain).toBe(domain);
    expect(await sendBetaEndNotices()).toBe(0);
    expect(await sendLimitWarnings()).toBe(0);
  });
});

describe("when limits start", () => {
  it("never before the tenant was told", () => {
    expect(isEnforced({ limitsStartAt: null })).toBe(false);
    expect(isEnforced({ limitsStartAt: inDays(3) })).toBe(false);
    expect(isEnforced({ limitsStartAt: inDays(-1) })).toBe(true);
  });

  it("keeps the promised date when the switch is moved earlier", () => {
    const promised = { limitsStartAt: inDays(40) };
    env.BETA_ENDS_AT = inDays(5);
    expect(isEnforced(promised, inDays(39))).toBe(false);
    expect(isEnforced(promised, inDays(41))).toBe(true);
  });

  it("follows the switch when it is moved later", () => {
    env.BETA_ENDS_AT = inDays(60);
    expect(isEnforced({ limitsStartAt: inDays(40) }, inDays(50))).toBe(false);
  });

  it("starts at once for apps created after the beta", async () => {
    const id = await makeTenant();
    await startTenantPlan(id);
    const row = await tenantRow(id);
    expect(isEnforced(row)).toBe(true);
    expect(row.founding).toBe(false);
  });
});

describe("email limits", () => {
  it("pauses sign-ups at the limit, before creating the user", async () => {
    const id = await limited();
    await setUsage(id, { emails: PLANS.free.emails });
    const email = newEmail();

    await expect(
      registerUser({ tenantId: id, email, password: PASSWORD })
    ).rejects.toMatchObject({ code: "SIGNUPS_PAUSED", statusCode: 403 });

    expect(mail.sendOtpEmail).not.toHaveBeenCalled();
    expect(
      await adminDb.select().from(users).where(eq(users.email, email))
    ).toHaveLength(0);
  });

  it("gives the last email to one of two racing sign-ups", async () => {
    const id = await limited();
    await setUsage(id, { emails: PLANS.free.emails - 1 });
    const send = vi.fn().mockResolvedValue(undefined);

    const results = await Promise.allSettled(
      Array.from({ length: 5 }, () => sendCounted(id, "signup", send))
    );

    expect(send).toHaveBeenCalledTimes(1);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect((await getUsage(id)).emails).toBe(PLANS.free.emails);
  });

  it("keeps sending to existing users up to twice the limit", async () => {
    const id = await limited();
    const send = vi.fn().mockResolvedValue(undefined);
    await setUsage(id, { emails: PLANS.free.emails * 2 - 1 });

    await sendCounted(id, "existing", send);
    await expect(sendCounted(id, "existing", send)).rejects.toMatchObject({
      code: "EMAIL_LIMIT_REACHED",
    });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("answers a password reset over the ceiling like an unknown address", async () => {
    const id = await limited();
    const user = await seedUser(id);
    await adminDb
      .update(users)
      .set({ isVerified: true })
      .where(eq(users.id, user.id));
    await setUsage(id, { emails: PLANS.free.emails * 2 });

    await expect(userForgotPassword(id, user.email)).resolves.toBeUndefined();
    await expect(userForgotPassword(id, newEmail())).resolves.toBeUndefined();
    expect(mail.sendOtpEmail).not.toHaveBeenCalled();
  });

  it("doesn't count an email that failed to send", async () => {
    const id = await limited();
    await expect(
      sendCounted(id, "existing", () => Promise.reject(new Error("smtp")))
    ).rejects.toThrow("smtp");
    expect((await getUsage(id)).emails).toBe(0);
  });

  it("gives Pro its own limits", async () => {
    const id = await limited({ plan: "pro" });
    await setUsage(id, { emails: PLANS.free.emails });
    await expect(assertSignupsOpen(id)).resolves.toBeUndefined();
    await setUsage(id, { emails: PLANS.pro.emails });
    await expect(assertSignupsOpen(id)).rejects.toMatchObject({
      code: "SIGNUPS_PAUSED",
    });
  });
});

describe("monthly active users", () => {
  it("counts each user once, and keeps the count after a deletion", async () => {
    const id = await makeTenant();
    const [a, b] = [await seedUser(id), await seedUser(id)];
    await Promise.all([
      recordActiveUser(id, a.id),
      recordActiveUser(id, a.id),
      recordActiveUser(id, b.id),
    ]);
    expect((await getUsage(id)).activeUsers).toBe(2);

    await gdprDeleteUser(id, a.id);
    expect((await getUsage(id)).activeUsers).toBe(2);
    expect(
      await adminDb
        .select()
        .from(usageActiveUsers)
        .where(eq(usageActiveUsers.userId, a.id))
    ).toHaveLength(0);
  });

  it("never throws", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(
      recordActiveUser(randomUUID(), randomUUID())
    ).resolves.toBeUndefined();
    expect(error).toHaveBeenCalled();
    error.mockRestore();
  });

  it("pauses sign-ups at the limit", async () => {
    const id = await limited();
    await setUsage(id, { activeUsers: PLANS.free.activeUsers });
    await expect(assertSignupsOpen(id)).rejects.toMatchObject({
      code: "SIGNUPS_PAUSED",
    });
    expect((await getBillingOverview(id)).signupsPaused).toBe(true);
  });
});

describe("Pro features", () => {
  it("need Pro for a new domain or cookie sessions", async () => {
    const id = await limited();
    await expect(
      setCustomDomain(id, `auth.${randomUUID()}.com`)
    ).rejects.toMatchObject({ code: "PLAN_UPGRADE_REQUIRED" });
    await expect(
      updateTenantSettings(id, { tokenTransport: "cookie" })
    ).rejects.toMatchObject({ code: "PLAN_UPGRADE_REQUIRED" });
  });

  it("stay with a free app that already uses them", async () => {
    const domain = `auth.${randomUUID()}.com`;
    const id = await limited({
      customDomain: domain,
      domainStatus: "active",
      settings: {
        riskThreshold: 0.7,
        failOpen: true,
        tokenTransport: "cookie",
      },
    });
    expect((await setCustomDomain(id, domain)).status).toBe("active");
    const saved = await updateTenantSettings(id, {
      tokenTransport: "cookie",
      riskThreshold: 0.6,
    });
    expect(saved.tokenTransport).toBe("cookie");
  });
});

describe("founding apps", () => {
  it("are marked during the beta until the places run out", async () => {
    env.BETA_ENDS_AT = undefined;
    const taken = (
      await adminDb.select().from(tenants).where(eq(tenants.founding, true))
    ).length;
    const id = await makeTenant();
    await startTenantPlan(id);
    expect((await tenantRow(id)).founding).toBe(taken < FOUNDING_APPS);
    expect((await tenantRow(id)).limitsStartAt).toBeNull();
  });
});

describe("emails to app owners", () => {
  // The job covers every tenant in the database, so put the others back.
  let untouched: string[] = [];
  beforeEach(async () => {
    untouched = (
      await adminDb
        .select({ id: tenants.id })
        .from(tenants)
        .where(isNull(tenants.limitsStartAt))
    ).map((t) => t.id);
  });
  afterEach(async () => {
    if (untouched.length > 0) {
      await adminDb
        .update(tenants)
        .set({ limitsStartAt: null })
        .where(inArray(tenants.id, untouched));
    }
  });
  const callsFor = async (mock: typeof mail.sendBetaEndEmail, id: string) => {
    const { adminEmail } = await tenantRow(id);
    return mock.mock.calls.filter(([to]) => to === adminEmail);
  };

  it("promise 30 days even when the switch is set to a past date", async () => {
    const id = await makeTenant();
    await sendBetaEndNotices();
    await sendBetaEndNotices();

    const calls = await callsFor(mail.sendBetaEndEmail, id);
    expect(calls).toHaveLength(1);
    const start = calls[0][2] as Date;
    expect(start.getTime()).toBeGreaterThan(inDays(29.9).getTime());
    const row = await tenantRow(id);
    expect(row.limitsStartAt).toEqual(start);
    expect(isEnforced(row)).toBe(false);
  });

  it("go out again when the date moves later", async () => {
    const id = await makeTenant();
    env.BETA_ENDS_AT = inDays(40);
    await sendBetaEndNotices();
    env.BETA_ENDS_AT = inDays(60);
    await sendBetaEndNotices();
    const calls = await callsFor(mail.sendBetaEndEmail, id);
    expect(calls.map((c) => c[2])).toEqual([
      expect.any(Date),
      env.BETA_ENDS_AT,
    ]);
  });

  it("go out for a date set by hand in SQL, with microseconds", async () => {
    const id = await makeTenant();
    await adminDb
      .update(tenants)
      .set({
        limitsStartAt: sql`date_trunc('second', NOW()) - INTERVAL '1.000001 s'`,
      })
      .where(eq(tenants.id, id));
    env.BETA_ENDS_AT = inDays(60);
    await sendBetaEndNotices();
    expect(await callsFor(mail.sendBetaEndEmail, id)).toHaveLength(1);
  });

  it("are retried, with no promise recorded, when sending fails", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    mail.sendBetaEndEmail.mockRejectedValue(new Error("down"));
    const id = await makeTenant();
    await sendBetaEndNotices();
    expect((await tenantRow(id)).limitsStartAt).toBeNull();

    mail.sendBetaEndEmail.mockResolvedValue(undefined);
    await sendBetaEndNotices();
    expect((await tenantRow(id)).limitsStartAt).not.toBeNull();
    error.mockRestore();
  });

  it("warn once at 80% and once at 100%", async () => {
    const id = await limited();
    const levels = async () =>
      (await callsFor(mail.sendLimitWarningEmail, id)).map(
        ([, input]) => (input as { reached: boolean }).reached
      );
    await setUsage(id, { emails: PLANS.free.emails * 0.8 - 1 });
    await sendLimitWarnings();
    expect(await levels()).toEqual([]);

    await setUsage(id, { emails: PLANS.free.emails * 0.8 });
    await sendLimitWarnings();
    await sendLimitWarnings();
    expect(await levels()).toEqual([false]);

    await setUsage(id, { emails: PLANS.free.emails });
    await sendLimitWarnings();
    await sendLimitWarnings();
    expect(await levels()).toEqual([false, true]);
  });
});

it("enforces the numbers the pricing page publishes", () => {
  const source = fs.readFileSync(
    path.resolve(__dirname, "../../../dashboard/lib/pricing.ts"),
    "utf8"
  );
  const published = (key: string) =>
    Number(
      new RegExp(`${key}: ([\\d_]+)`).exec(source)?.[1].replaceAll("_", "")
    );
  expect(published("FREE_MONTHLY_USERS")).toBe(PLANS.free.activeUsers);
  expect(published("FREE_MONTHLY_EMAILS")).toBe(PLANS.free.emails);
  expect(published("PRO_MONTHLY_USERS")).toBe(PLANS.pro.activeUsers);
  expect(published("PRO_MONTHLY_EMAILS")).toBe(PLANS.pro.emails);
  expect(published("FOUNDING_APPS")).toBe(FOUNDING_APPS);
});
