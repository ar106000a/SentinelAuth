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
import { and, eq, inArray, isNull, sql } from "drizzle-orm";

const mail = vi.hoisted(() => ({
  sendOtpEmail: vi.fn(),
  sendGoogleLinkedEmail: vi.fn(),
  sendBetaEndEmail: vi.fn(),
  sendLimitWarningEmail: vi.fn(),
}));
vi.mock("../services/email.service.js", () => mail);

import { env } from "../config/env.js";
import {
  EXTRA_EMAILS,
  FOUNDING_APPS,
  PLANS,
  RISK_CHECKS_PER_MONTH,
} from "../config/plans.js";
import { adminDb } from "../db/index.js";
import {
  riskLogs,
  tenants,
  tenantUsage,
  usageActiveUsers,
  users,
} from "../db/schema/index.js";
import {
  foundingPlacesOpen,
  getBillingOverview,
  getPlanSummary,
  getUsage,
  isEnforced,
  setExtraEmailsCap,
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
import { chargeExtraEmails } from "../services/extra-emails.service.js";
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
  values: Partial<typeof tenantUsage.$inferInsert>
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

describe("getPlanSummary", () => {
  it("follows the beta switch and the founding discount", async () => {
    const id = await makeTenant({ founding: true, limitsStartAt: inDays(-1) });
    expect(await getPlanSummary(id)).toEqual({
      id: "free",
      phase: "live",
      foundingOffer: true,
    });

    env.BETA_ENDS_AT = inDays(5);
    expect((await getPlanSummary(id)).phase).toBe("notice");
    env.BETA_ENDS_AT = undefined;
    expect((await getPlanSummary(id)).phase).toBe("beta");

    await adminDb
      .update(tenants)
      .set({ plan: "pro", foundingDiscountUsedAt: new Date() })
      .where(eq(tenants.id, id));
    expect(await getPlanSummary(id)).toMatchObject({
      id: "pro",
      foundingOffer: false,
    });
  });
});

describe("foundingPlacesOpen", () => {
  it("is open during the beta while places are left, never after", async () => {
    expect(await foundingPlacesOpen()).toBe(false); // beforeEach ended the beta
    env.BETA_ENDS_AT = undefined;
    const taken = (
      await adminDb.select().from(tenants).where(eq(tenants.founding, true))
    ).length;
    expect(await foundingPlacesOpen()).toBe(taken < FOUNDING_APPS);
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

describe("the Custom plan", () => {
  it("uses the limits agreed with the app", async () => {
    const id = await limited({
      plan: "custom",
      planSource: "manual",
      customActiveUsers: 200_000,
      customEmails: 300_000,
    });
    await setUsage(id, { emails: 299_999, activeUsers: 199_999 });
    await expect(assertSignupsOpen(id)).resolves.toBeUndefined();
    await setUsage(id, { emails: 300_000 });
    await expect(assertSignupsOpen(id)).rejects.toMatchObject({
      code: "SIGNUPS_PAUSED",
    });
    const domain = `auth.${randomUUID()}.com`;
    expect((await setCustomDomain(id, domain)).domain).toBe(domain);
  });
});

describe("extra emails", () => {
  const LIMIT = PLANS.pro.emails;
  const fetchMock = vi.fn();
  const usageRow = async (id: string, month = usageMonth()) =>
    (
      await adminDb
        .select()
        .from(tenantUsage)
        .where(and(eq(tenantUsage.tenantId, id), eq(tenantUsage.month, month)))
    )[0];
  /** A Pro app with a running subscription. $1 buys 2,000 emails. */
  const subscriber = (values: Partial<typeof tenants.$inferInsert> = {}) =>
    limited({
      plan: "pro",
      planSource: "paddle",
      paddleStatus: "active",
      paddleSubscriptionId: `sub_${randomUUID()}`,
      planRenewsAt: inDays(0.5),
      ...values,
    });
  const chargesFor = async (id: string) => {
    const { paddleSubscriptionId } = await tenantRow(id);
    return fetchMock.mock.calls
      .filter(([url]) => String(url).includes(paddleSubscriptionId!))
      .map(([, init]) => JSON.parse(init.body));
  };
  const answer = (status: number, body: unknown) =>
    fetchMock.mockImplementation(
      async () => new Response(JSON.stringify(body), { status })
    );

  beforeEach(() => {
    env.PADDLE_API_KEY = "pdl_sdbx_apikey_test";
    env.PADDLE_EXTRA_EMAILS_PRICE_ID = "pri_extra";
    fetchMock.mockReset();
    answer(201, { data: { id: "sub" } });
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => {
    delete env.PADDLE_API_KEY;
    delete env.PADDLE_EXTRA_EMAILS_PRICE_ID;
    vi.unstubAllGlobals();
  });

  it("are off until the app turns them on", async () => {
    const id = await subscriber();
    await setUsage(id, { emails: LIMIT });
    await expect(assertSignupsOpen(id)).rejects.toMatchObject({
      code: "SIGNUPS_PAUSED",
    });
    await sendCounted(id, "existing", async () => {});
    expect((await usageRow(id)).extraEmails).toBe(0);
  });

  it("keep sign-ups open and count only emails sent while on", async () => {
    const id = await subscriber();
    await setUsage(id, { emails: LIMIT + 300 });
    await setExtraEmailsCap(id, 1);
    await expect(assertSignupsOpen(id)).resolves.toBeUndefined();
    await sendCounted(id, "signup", async () => {});
    await sendCounted(id, "existing", async () => {});
    expect(await usageRow(id)).toMatchObject({
      emails: LIMIT + 302,
      extraEmails: 2,
    });
  });

  it("never pass the agreed amount, even in parallel", async () => {
    const id = await subscriber({ extraEmailsCapUsd: 1 });
    await setUsage(id, { emails: LIMIT + 1_998, extraEmails: 1_998 });
    const results = await Promise.allSettled(
      Array.from({ length: 6 }, () => sendCounted(id, "signup", async () => {}))
    );
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(2);
    expect((await usageRow(id)).extraEmails).toBe(2_000);

    // Existing users keep the free allowance up to twice the limit.
    await sendCounted(id, "existing", async () => {});
    expect((await usageRow(id)).extraEmails).toBe(2_000);
    expect((await getBillingOverview(id)).extraEmails).toMatchObject({
      capUsd: 1,
      costUsd: 1,
    });
  });

  it("go past twice the limit for existing users while paid for", async () => {
    const id = await subscriber({ extraEmailsCapUsd: 100 });
    await setUsage(id, { emails: LIMIT * 2, extraEmails: LIMIT });
    await sendCounted(id, "existing", async () => {});
    expect((await usageRow(id)).extraEmails).toBe(LIMIT + 1);
  });

  it("aren't counted when sending fails", async () => {
    const id = await subscriber({ extraEmailsCapUsd: 1 });
    await setUsage(id, { emails: LIMIT });
    await expect(
      sendCounted(id, "signup", () => Promise.reject(new Error("smtp")))
    ).rejects.toThrow("smtp");
    expect(await usageRow(id)).toMatchObject({ emails: LIMIT, extraEmails: 0 });
  });

  it("don't raise the active-user limit", async () => {
    const id = await subscriber({ extraEmailsCapUsd: 100 });
    await setUsage(id, { activeUsers: PLANS.pro.activeUsers });
    await expect(assertSignupsOpen(id)).rejects.toMatchObject({
      code: "SIGNUPS_PAUSED",
    });
  });

  it("need a paid-up subscription that isn't ending", async () => {
    for (const values of [
      { plan: "free" as const, paddleStatus: null },
      { planSource: "manual" as const, paddleStatus: null },
      { paddleStatus: "past_due" },
      { planEndsAt: inDays(5) },
    ]) {
      const id = await subscriber(values);
      await expect(setExtraEmailsCap(id, 10)).rejects.toMatchObject({
        code: "EXTRA_EMAILS_UNAVAILABLE",
      });
      // Turning them off always works.
      await expect(setExtraEmailsCap(id, null)).resolves.toBeUndefined();
      await adminDb
        .update(tenants)
        .set({ extraEmailsCapUsd: 10 })
        .where(eq(tenants.id, id));
      expect((await tenantRow(id)).extraEmailsCapUsd).toBe(10);
      await setUsage(id, { emails: LIMIT });
      await expect(assertSignupsOpen(id)).rejects.toMatchObject({
        code: "SIGNUPS_PAUSED",
      });
    }
  });

  it("leave an audit record of what was agreed", async () => {
    const id = await subscriber();
    await setExtraEmailsCap(id, 25);
    await setExtraEmailsCap(id, 25);
    const logs = await adminDb
      .select()
      .from(riskLogs)
      .where(
        and(
          eq(riskLogs.tenantId, id),
          eq(riskLogs.eventType, "extra_emails_changed")
        )
      );
    expect(logs).toHaveLength(1);
    expect(logs[0].features).toEqual({
      fromUsdPerMonth: null,
      toUsdPerMonth: 25,
      usdPerThousand: 0.5,
    });
  });

  const LAST_MONTH = usageMonth(
    new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 0))
  );
  const owe = (id: string, extraEmails: number, month = LAST_MONTH) =>
    adminDb.insert(tenantUsage).values({
      tenantId: id,
      month,
      emails: LIMIT + extraEmails,
      extraEmails,
    });

  it("wait until the last day before the renewal", async () => {
    // Paddle would drop them if the subscription were cancelled before then.
    const id = await subscriber({ planRenewsAt: inDays(5) });
    await owe(id, 2_000);
    await chargeExtraEmails();
    expect(await chargesFor(id)).toEqual([]);
    await chargeExtraEmails(inDays(4.5));
    expect(await chargesFor(id)).toHaveLength(1);
  });

  it("go on the next bill once, in full thousands, after the month ends", async () => {
    const id = await subscriber({ extraEmailsCapUsd: 10 });
    await owe(id, 3_999);
    await owe(id, 5_000, usageMonth());
    await Promise.all([chargeExtraEmails(), chargeExtraEmails()]);
    await chargeExtraEmails(inDays(0.2));
    expect(await chargesFor(id)).toEqual([
      {
        effective_from: "next_billing_period",
        items: [{ price_id: "pri_extra", quantity: 3 }],
      },
    ]);
  });

  it("are charged at once when the subscription is ending", async () => {
    const id = await subscriber({ planEndsAt: inDays(5) });
    await owe(id, 2_000, usageMonth());
    await chargeExtraEmails();
    expect(await chargesFor(id)).toEqual([
      {
        effective_from: "immediately",
        items: [{ price_id: "pri_extra", quantity: 2 }],
      },
    ]);
  });

  it("let a single thousand go when the subscription is ending", async () => {
    const id = await subscriber({ planEndsAt: inDays(5) });
    await owe(id, 1_999);
    await chargeExtraEmails();
    expect(await chargesFor(id)).toEqual([]);
  });

  it("wait while a payment is overdue", async () => {
    const id = await subscriber({ paddleStatus: "past_due" });
    await owe(id, 2_000);
    await chargeExtraEmails();
    expect(await chargesFor(id)).toEqual([]);
  });

  it("are tried again an hour after a refusal, never after a lost answer", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const refused = await subscriber();
    await owe(refused, 2_000);
    answer(400, { error: { code: "subscription_locked_renewal" } });
    await chargeExtraEmails();
    await chargeExtraEmails();
    expect(await chargesFor(refused)).toHaveLength(1);
    answer(201, { data: { id: "sub" } });
    await chargeExtraEmails(inDays(0.1));
    expect(await chargesFor(refused)).toHaveLength(2);
    expect((await usageRow(refused, LAST_MONTH)).extraEmailsCharged).toBe(
      2_000
    );

    const lost = await subscriber();
    await owe(lost, 2_000);
    fetchMock.mockRejectedValue(new Error("timeout"));
    await chargeExtraEmails();
    await chargeExtraEmails(inDays(0.1));
    expect(await chargesFor(lost)).toHaveLength(1);
    error.mockRestore();
  });

  it("warn when they start and near the agreed amount", async () => {
    const id = await subscriber({ extraEmailsCapUsd: 1 });
    await setUsage(id, { emails: LIMIT + 1_600, extraEmails: 1_600 });
    await sendLimitWarnings();
    await sendLimitWarnings();
    const { adminEmail } = await tenantRow(id);
    expect(
      mail.sendLimitWarningEmail.mock.calls
        .filter(([to]) => to === adminEmail)
        .map(([, i]) => [i.what, i.reached, i.limit, i.extraEmailsOn])
    ).toEqual([
      ["emails", true, LIMIT, true],
      ["extra emails", false, 2_000, true],
    ]);
  });
});

it("enforces the numbers the pricing page publishes", () => {
  const source = fs.readFileSync(
    path.resolve(__dirname, "../../../dashboard/lib/pricing.ts"),
    "utf8"
  );
  const published = (key: string) =>
    Number(
      new RegExp(`${key}: ([\\d_.]+)`).exec(source)?.[1].replaceAll("_", "")
    );
  expect(published("FREE_MONTHLY_USERS")).toBe(PLANS.free.activeUsers);
  expect(published("FREE_MONTHLY_EMAILS")).toBe(PLANS.free.emails);
  expect(published("PRO_MONTHLY_USERS")).toBe(PLANS.pro.activeUsers);
  expect(published("PRO_MONTHLY_EMAILS")).toBe(PLANS.pro.emails);
  expect(published("EXTRA_EMAILS_USD_PER_THOUSAND")).toBe(
    EXTRA_EMAILS.USD_PER_THOUSAND
  );
  expect(published("FOUNDING_APPS")).toBe(FOUNDING_APPS);
  expect(published("RISK_CHECKS_PER_MONTH")).toBe(RISK_CHECKS_PER_MONTH);
});
