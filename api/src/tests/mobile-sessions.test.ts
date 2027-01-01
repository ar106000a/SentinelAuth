/** How long sessions of customers' mobile apps last, and what ends them. */
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { and, eq } from "drizzle-orm";
import app from "../index.js";
import { adminDb } from "../db/index.js";
import {
  refreshTokenHistory,
  riskLogs,
  sessions,
  users,
} from "../db/schema/index.js";
import { runRefreshCleanup } from "../services/refresh-cleanup.service.js";
import { updateTenantSettings } from "../services/tenant-settings.service.js";
import { hashPassword } from "../utils/crypto.js";
import { hashToken } from "../utils/jwt.js";
import { cleanupTenants, seedTenant } from "./utils/seed.js";
import { turnOnTwoFactor } from "./utils/two-factor.js";
import { generate } from "./utils/totp.js";

vi.mock("../services/email.service.js", () => ({
  sendOtpEmail: vi.fn().mockResolvedValue(undefined),
  sendSecurityNotice: vi.fn().mockResolvedValue(undefined),
}));

const ADMIN = "mobile-sessions@sentineltest.com";
const APP_ID = "com.example.game";
const ORIGIN = "https://app.example.com";
const PASSWORD = "Correct-horse-battery-7";
const SECOND = 1000;
const DAY = 24 * 60 * 60 * SECOND;

let tenantId: string;
let phone: Record<string, string>;
let website: Record<string, string>;

beforeAll(async () => {
  await cleanupTenants([ADMIN]);
  const { tenant, publishableKey } = await seedTenant({ adminEmail: ADMIN });
  tenantId = tenant.id;
  await updateTenantSettings(tenantId, {
    mobileApps: [APP_ID],
    allowedOrigins: [ORIGIN],
  });
  const Authorization = `Bearer ${publishableKey}`;
  phone = { Authorization, "X-SentinelAuth-App": APP_ID };
  website = { Authorization, Origin: ORIGIN };
});
afterAll(() => cleanupTenants([ADMIN]));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
});
afterEach(() => {
  vi.useRealTimers();
});
const wait = (ms: number) => vi.setSystemTime(Date.now() + ms);

interface Tokens {
  accessToken: string;
  refreshToken: string;
}

async function post<T = Tokens>(
  path: string,
  headers: Record<string, string>,
  body: object
): Promise<{ status: number; data: T; code?: string }> {
  const res = await app.fetch(
    new Request(`http://localhost/api/auth/${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify(body),
    })
  );
  const json = (await res.json()) as { data: T; error?: { code: string } };
  return { status: res.status, data: json.data, code: json.error?.code };
}

let counter = 0;
async function newUser(): Promise<string> {
  const email = `player${++counter}@example.com`;
  await adminDb.insert(users).values({
    tenantId,
    email,
    passwordHash: await hashPassword(PASSWORD),
    isVerified: true,
  });
  return email;
}

/** Signs a new user in and returns the refresh token. */
async function signIn(from = phone): Promise<string> {
  const email = await newUser();
  const res = await post("login", from, { email, password: PASSWORD });
  expect(res.status).toBe(200);
  return res.data.refreshToken;
}

const refresh = (refreshToken: string, from = phone) =>
  post("refresh", from, { refreshToken });

/** A refresh that has to work. Returns the next token. */
async function next(refreshToken: string, from = phone): Promise<string> {
  const res = await refresh(refreshToken, from);
  expect(res.status, res.code).toBe(200);
  return res.data.refreshToken;
}

async function sessionOf(refreshToken: string) {
  const [row] = await adminDb
    .select({
      id: sessions.id,
      userId: sessions.userId,
      isRevoked: sessions.isRevoked,
      idle: sessions.refreshIdleExpiresAt,
      absolute: sessions.refreshAbsoluteExpiresAt,
    })
    .from(refreshTokenHistory)
    .innerJoin(sessions, eq(sessions.id, refreshTokenHistory.sessionId))
    .where(eq(refreshTokenHistory.tokenHash, hashToken(refreshToken)));
  return row;
}

const daysLeft = (until: Date | null) =>
  Math.round((until!.getTime() - Date.now()) / DAY);

async function expectEnded(refreshToken: string): Promise<void> {
  const session = await sessionOf(refreshToken);
  expect(session.isRevoked).toBe(true);
  const logged = await adminDb
    .select({ id: riskLogs.id })
    .from(riskLogs)
    .where(
      and(
        eq(riskLogs.userId, session.userId),
        eq(riskLogs.eventType, "refresh_token_reuse_detected")
      )
    );
  expect(logged).toHaveLength(1);
}

describe("how long a session lasts", () => {
  it("in an app, 90 days without use", async () => {
    const token = await signIn();
    wait(89 * DAY);
    const renewed = await next(token);

    wait(91 * DAY);
    const res = await refresh(renewed);
    expect(res.status).toBe(401);
    expect(res.code).toBe("REFRESH_TOKEN_INVALID");
  });

  it("in an app, a year in any case", async () => {
    let token = await signIn();
    for (let day = 80; day <= 320; day += 80) {
      wait(80 * DAY);
      token = await next(token);
    }
    wait(44 * DAY);
    token = await next(token);
    wait(2 * DAY);
    expect((await refresh(token)).status).toBe(401);
  });

  it("on a website, 7 days without use and 30 in any case, as before", async () => {
    const token = await signIn(website);
    const session = await sessionOf(token);
    expect(daysLeft(session.idle)).toBe(7);
    expect(daysLeft(session.absolute)).toBe(30);

    wait(6 * DAY);
    const renewed = await next(token, website);
    expect(daysLeft((await sessionOf(renewed)).idle)).toBe(7);
    wait(8 * DAY);
    expect((await refresh(renewed, website)).status).toBe(401);
  });

  it("depends on where it started, not on who refreshes it", async () => {
    const token = await next(await signIn(website), phone);
    expect(daysLeft((await sessionOf(token)).idle)).toBe(7);
  });

  it("is the same after a second step, with a code or a recovery code", async () => {
    const email = await newUser();
    const first = await post("login", phone, { email, password: PASSWORD });
    const { secret, recoveryCodes } = await turnOnTwoFactor(
      { ...phone, "X-User-Token": first.data.accessToken },
      PASSWORD
    );
    wait(60 * SECOND); // each authenticator code works once

    for (const answer of [
      { code: await generate({ secret }) },
      { recoveryCode: recoveryCodes[0] },
    ]) {
      const asked = await post<{ sessionChallenge: string }>("login", phone, {
        email,
        password: PASSWORD,
      });
      const { sessionChallenge } = asked.data;
      const res = await post("mfa/verify", phone, {
        sessionChallenge,
        ...answer,
      });
      expect(res.status, res.code).toBe(200);
      const session = await sessionOf(res.data.refreshToken);
      expect(daysLeft(session.idle)).toBe(90);
      expect(daysLeft(session.absolute)).toBe(365);
    }
  }, 20_000); // hashing the recovery codes takes seconds
});

describe("an app that never got the answer to a refresh", () => {
  it("stays signed in when it asks again after the 10 seconds", async () => {
    const token = await signIn();
    const lost = await next(token);

    wait(30 * SECOND);
    const renewed = await next(token);

    expect(renewed).not.toBe(lost);
    await next(renewed);
  });

  it("stays signed in when it asks again weeks later", async () => {
    const token = await signIn();
    await next(token);
    // The hourly job forgets the lost token's text in the meantime.
    wait(60 * DAY);
    await runRefreshCleanup();
    await next(await next(token));
  });

  it("stays signed in when several answers in a row are lost", async () => {
    const token = await signIn();
    await next(token);
    for (let i = 0; i < 3; i++) {
      wait(30 * SECOND);
      await next(token);
    }
    wait(30 * SECOND);
    await next(await next(token));
  });

  it("gets the same answer again within the 10 seconds, as before", async () => {
    const token = await signIn();
    const lost = await next(token);
    expect(await next(token)).toBe(lost);

    wait(30 * SECOND);
    const second = await next(token);
    expect(await next(token)).toBe(second);
  });

  it("can't be on a website: there the session ends, as before", async () => {
    const token = await signIn(website);
    await next(token, website);
    wait(30 * SECOND);
    // Naming an app doesn't change that.
    expect((await refresh(token, phone)).status).toBe(401);
    await expectEnded(token);
  });
});

describe("a stolen token still ends an app's session", () => {
  it("when its successor was used", async () => {
    const stolen = await signIn();
    const current = await next(await next(stolen));
    wait(30 * SECOND);

    expect((await refresh(stolen)).status).toBe(401);

    await expectEnded(stolen);
    expect((await refresh(current)).status).toBe(401);
  });

  it("when its successor was used and the server's clock went back", async () => {
    const stolen = await signIn();
    const second = await next(stolen);
    wait(-5 * SECOND);
    await next(second);
    wait(60 * SECOND);

    expect((await refresh(stolen)).status).toBe(401);
    await expectEnded(stolen);
  });

  it("when two hold copies: the second to refresh is found out", async () => {
    const stolen = await signIn();
    const owners = await next(stolen);
    wait(30 * SECOND);
    const thiefs = await next(stolen);
    wait(30 * SECOND);

    expect((await refresh(owners)).status).toBe(401);

    await expectEnded(owners);
    expect((await refresh(thiefs)).status).toBe(401);
  });

  it("when the owner refreshes after a thief with the current token", async () => {
    const stolen = await signIn();
    const thiefs = await next(stolen);
    wait(30 * SECOND);
    await next(stolen);
    wait(30 * SECOND);

    expect((await refresh(thiefs)).status).toBe(401);
    await expectEnded(stolen);
  });
});

it("answers refreshes of one session at the same moment", async () => {
  for (let i = 0; i < 4; i++) {
    const token = await signIn();
    const lost = await next(token);
    wait(30 * SECOND);
    const answers = await Promise.all(
      Array.from({ length: 5 }, () => [refresh(token), refresh(lost)]).flat()
    );
    // Whoever is first decides who is refused, but nobody gets a 500.
    for (const { status } of answers) expect([200, 401]).toContain(status);
    expect(answers.some(({ status }) => status === 200)).toBe(true);
  }
}, 20_000);
