// Signing in and up waits for other services: the risk engine, the email
// provider, the breached-password check. When one of them is slow, only the
// people who need it may notice. Everyone else has to be able to sign in, which
// fails as soon as the waiting requests hold all database connections.
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
  type Mock,
} from "vitest";
import argon2 from "argon2";
import { randomUUID } from "crypto";
import { and, eq, like } from "drizzle-orm";
import app from "../index.js";
import { adminDb } from "../db/index.js";
import { otpTokens, sessions, tenants, users } from "../db/schema/index.js";
import { sendOtpEmail } from "../services/email.service.js";
import { isPasswordPwned } from "../services/hibp.service.js";
import { getRiskScore } from "../services/risk.service.js";
import { generateOtp } from "../utils/crypto.js";
import { cleanupTenants, seedTenant } from "./utils/seed.js";

vi.mock("../services/email.service.js", () => ({
  sendOtpEmail: vi.fn().mockResolvedValue(undefined),
}));

const BUSY_APP = "slow-busy@sentineltest.com";
const OTHER_APP = "slow-other@sentineltest.com";
const NEW_CUSTOMERS = "slow-signup-";
const PASSWORD = "SecurePassword!123";
const NEUTRAL_SCORE = 0.5;

// More people than there are database connections (20 for apps, 5 for our own
// customers' accounts).
const CROWD = 25;
const CUSTOMER_CROWD = 8;

let busyApp: { id: string; key: string };
let otherApp: { id: string; key: string };
let passwordHash: string;

const post = (path: string, body: object, key?: string) =>
  app.fetch(
    new Request(`http://localhost${path}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(key === undefined ? {} : { Authorization: `Bearer ${key}` }),
      },
      body: JSON.stringify(body),
    })
  );

async function createUsers(
  tenantId: string,
  amount: number,
  isVerified = true
) {
  return adminDb
    .insert(users)
    .values(
      Array.from({ length: amount }, () => ({
        tenantId,
        email: `slow-${randomUUID()}@example.com`,
        passwordHash,
        isVerified,
      }))
    )
    .returning({ id: users.id, email: users.email });
}

const signIn = (email: string, on = busyApp) =>
  post("/api/auth/login", { email, password: PASSWORD }, on.key);

/** Someone who needs none of the slow services: signs in to another app. */
async function bystanderSignsIn(): Promise<number> {
  const [user] = await createUsers(otherApp.id, 1);
  return (await signIn(user.email, otherApp)).status;
}

/**
 * Sends the crowd's requests while `service` doesn't answer, runs `bystander`,
 * and then lets `service` answer. Returns everyone's status codes.
 */
async function whileWaitingFor<T>(
  service: Mock,
  answer: T,
  crowd: Array<() => Response | Promise<Response>>,
  bystander: () => Promise<number>
) {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  service.mockClear();
  service.mockImplementation(async () => {
    await gate;
    return answer;
  });
  try {
    const waiting = crowd.map((send) => send());
    // All of them have to get this far. When they hold a connection while they
    // wait, the last ones never do.
    await vi
      .waitFor(() => expect(service).toHaveBeenCalledTimes(crowd.length), 4000)
      .catch(() => {});
    service.mockImplementation(async () => answer);
    const bystanderStatus = await bystander();
    release();
    const statuses = (await Promise.all(waiting)).map((res) => res.status);
    return { bystander: bystanderStatus, crowd: [...new Set(statuses)] };
  } finally {
    release();
  }
}

beforeAll(async () => {
  await cleanupTenants([BUSY_APP, OTHER_APP]);
  // Quick to check, so that the crowd arrives together.
  passwordHash = await argon2.hash(PASSWORD, { memoryCost: 1024, timeCost: 2 });
  const busy = await seedTenant({ adminEmail: BUSY_APP });
  const other = await seedTenant({ adminEmail: OTHER_APP });
  busyApp = { id: busy.tenant.id, key: busy.rawSecret };
  otherApp = { id: other.tenant.id, key: other.rawSecret };
  await adminDb
    .update(tenants)
    .set({ passwordHash })
    .where(eq(tenants.id, otherApp.id));
});

afterEach(async () => {
  vi.mocked(getRiskScore).mockResolvedValue(NEUTRAL_SCORE);
  vi.mocked(sendOtpEmail).mockResolvedValue(undefined);
  vi.mocked(isPasswordPwned).mockResolvedValue(false);
  await adminDb
    .update(tenants)
    .set({ settings: { riskThreshold: 0.7, failOpen: true } })
    .where(eq(tenants.id, busyApp.id));
});

afterAll(async () => {
  await cleanupTenants([BUSY_APP, OTHER_APP]);
  await adminDb
    .delete(tenants)
    .where(like(tenants.adminEmail, `${NEW_CUSTOMERS}%`));
});

describe("other people can still sign in while", { timeout: 20_000 }, () => {
  it("sign-ins wait for the risk engine", async () => {
    const people = await createUsers(busyApp.id, CROWD);

    expect(
      await whileWaitingFor(
        vi.mocked(getRiskScore),
        NEUTRAL_SCORE,
        people.map(
          ({ email }) =>
            () =>
              signIn(email)
        ),
        bystanderSignsIn
      )
    ).toEqual({ bystander: 200, crowd: [200] });
  });

  it("sign-ins wait for their code to be emailed", async () => {
    await adminDb
      .update(tenants)
      .set({ settings: { riskThreshold: 0, failOpen: true } })
      .where(eq(tenants.id, busyApp.id));
    const people = await createUsers(busyApp.id, CROWD);

    expect(
      await whileWaitingFor(
        vi.mocked(sendOtpEmail),
        undefined,
        people.map(
          ({ email }) =>
            () =>
              signIn(email)
        ),
        bystanderSignsIn
      )
    ).toEqual({ bystander: 200, crowd: [200] });
  });

  it("sign-ups wait for their code to be emailed", async () => {
    const signUp = () =>
      post(
        "/api/auth/register",
        { email: `slow-${randomUUID()}@example.com`, password: PASSWORD },
        busyApp.key
      );

    expect(
      await whileWaitingFor(
        vi.mocked(sendOtpEmail),
        undefined,
        Array.from({ length: CROWD }, () => signUp),
        bystanderSignsIn
      )
    ).toEqual({ bystander: 200, crowd: [201] });
  });

  it("new passwords are checked against known breaches", async () => {
    const { rawOtp, otpHash } = generateOtp();
    const people = await createUsers(busyApp.id, CROWD, false);
    await adminDb.insert(otpTokens).values(
      people.map(({ id }) => ({
        tenantId: busyApp.id,
        userId: id,
        tokenHash: otpHash,
        type: "email_verification",
        expiresAt: new Date(Date.now() + 600_000),
      }))
    );

    expect(
      await whileWaitingFor(
        vi.mocked(isPasswordPwned),
        false,
        people.map(
          ({ email }) =>
            () =>
              post(
                "/api/auth/verify-email",
                { email, otp: rawOtp, password: "AnotherSecure!456" },
                busyApp.key
              )
        ),
        bystanderSignsIn
      )
    ).toEqual({ bystander: 200, crowd: [200] });
  });

  it("new customers wait for their code to be emailed", async () => {
    const signUp = () =>
      post("/tenants/register", {
        name: "Slow Mail Ltd",
        adminEmail: `${NEW_CUSTOMERS}${randomUUID()}@sentineltest.com`,
        password: PASSWORD,
      });
    const customerLogsIn = async () =>
      (
        await post("/dashboard/login", {
          adminEmail: OTHER_APP,
          password: PASSWORD,
        })
      ).status;

    expect(
      await whileWaitingFor(
        vi.mocked(sendOtpEmail),
        undefined,
        Array.from({ length: CUSTOMER_CROWD }, () => signUp),
        customerLogsIn
      )
    ).toEqual({ bystander: 200, crowd: [201] });
  });
});

describe("a password reset while a sign-in is still waiting", () => {
  it("wins: the sign-in with the old password is refused", async () => {
    const [user] = await createUsers(busyApp.id, 1);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    vi.mocked(getRiskScore).mockClear();
    vi.mocked(getRiskScore).mockImplementationOnce(async () => {
      await gate;
      return NEUTRAL_SCORE;
    });
    const waiting = signIn(user.email);
    await vi.waitFor(() => expect(getRiskScore).toHaveBeenCalledTimes(1));

    await post("/api/auth/forgot-password", { email: user.email }, busyApp.key);
    const code = await vi.waitFor(() => {
      const sent = vi
        .mocked(sendOtpEmail)
        .mock.calls.find(([to]) => to === user.email);
      expect(sent).toBeDefined();
      return sent![1];
    });
    const reset = await vi.waitFor(async () => {
      const res = await post(
        "/api/auth/reset-password",
        { email: user.email, otp: code, newPassword: "AnotherSecure!456" },
        busyApp.key
      );
      expect(res.status).toBe(200);
      return res;
    });
    expect(reset.status).toBe(200);
    release();

    expect((await waiting).status).toBe(401);
    const live = await adminDb
      .select({ id: sessions.id })
      .from(sessions)
      .where(and(eq(sessions.userId, user.id), eq(sessions.isRevoked, false)));
    expect(live).toEqual([]);
  });
});
