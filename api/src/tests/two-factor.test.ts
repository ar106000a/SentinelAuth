// Two-factor for apps' users: turning it on and off, recovery codes, a lost
// phone, and what someone with only part of the proof can't do.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import argon2 from "argon2";
import { randomUUID } from "crypto";
import { and, eq, isNull } from "drizzle-orm";
import { generateSecret } from "otplib";
import app from "../index.js";
import { adminDb } from "../db/index.js";
import {
  mfaEnrollments,
  otpTokens,
  recoveryCodes,
  riskLogs,
  sessions,
  tenants,
  users,
} from "../db/schema/index.js";
import { sendOtpEmail, sendSecurityNotice } from "../services/email.service.js";
import { backgroundWorkDone } from "../lib/background.js";
import { redis } from "../lib/redis.js";
import { encryptMfaSecret } from "../utils/crypto.js";
import { cleanupTenants, seedTenant } from "./utils/seed.js";
import { generate } from "./utils/totp.js";
import { heardOf, listen } from "./utils/webhooks.js";

vi.mock("../services/email.service.js", () => ({
  sendOtpEmail: vi.fn().mockResolvedValue(undefined),
  sendSecurityNotice: vi.fn().mockResolvedValue(undefined),
}));

const OWNER = "two-factor@sentineltest.com";
const PASSWORD = "SecurePassword!123";
let tenantId: string;
let secretKey: string;
let passwordHash: string;

interface Person {
  id: string;
  email: string;
  secret: string;
  codes: string[];
}
interface Answer {
  status: number;
  headers: Headers;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  data: any;
  error?: { message: string; code: string };
}

async function call(
  method: string,
  path: string,
  body?: object,
  token?: string
): Promise<Answer> {
  const res = await app.fetch(
    new Request(`http://localhost${path}`, {
      method,
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${secretKey}`,
        ...(token ? { "X-User-Token": token } : {}),
      },
      body: body && JSON.stringify(body),
    })
  );
  const json = (await res.json()) as Omit<Answer, "status" | "headers">;
  return { status: res.status, headers: res.headers, ...json };
}
const post = (path: string, body: object, token?: string) =>
  call("POST", `/api/auth/${path}`, body, token);
const status = (token: string) =>
  call("GET", "/api/auth/mfa/status", undefined, token);

async function newPerson(password: string | null = PASSWORD): Promise<Person> {
  const [user] = await adminDb
    .insert(users)
    .values({
      tenantId,
      email: `person-${randomUUID()}@example.com`,
      passwordHash: password && passwordHash,
      isVerified: true,
    })
    .returning();
  return { id: user.id, email: user.email, secret: "", codes: [] };
}

const appCode = (secret: string) => generate({ secret });
const login = (p: Person, password = PASSWORD) =>
  post("login", { email: p.email, password });

/** The first step of a sign-in with two-factor on. */
async function challenge(p: Person): Promise<string> {
  const { status, data } = await login(p);
  expect(status).toBe(200);
  expect(data.mfaMethod).toBe("totp");
  return data.sessionChallenge;
}

/** Turns two-factor on the whole way, and returns the session used for it. */
async function turnOn(p: Person): Promise<string> {
  const token = (await login(p)).data.accessToken as string;
  const setup = await post("mfa/setup", { password: PASSWORD }, token);
  expect(setup.status).toBe(200);
  const { setupToken, secret } = setup.data;
  const confirmed = await post(
    "mfa/confirm",
    { setupToken, code: await appCode(secret) },
    token
  );
  expect(confirmed.status).toBe(200);
  expect((await post("mfa/enable", { setupToken }, token)).status).toBe(200);
  p.secret = secret;
  p.codes = confirmed.data.recoveryCodes;
  return token;
}

async function enrolled(): Promise<Person & { token: string }> {
  const p = await newPerson();
  const token = await turnOn(p);
  return Object.assign(p, { token });
}

const row = async (p: Person) =>
  (await adminDb.select().from(users).where(eq(users.id, p.id)))[0];
const unusedCodes = async (p: Person) =>
  (
    await adminDb
      .select()
      .from(recoveryCodes)
      .where(and(eq(recoveryCodes.userId, p.id), isNull(recoveryCodes.usedAt)))
  ).length;
const events = async (p: Person) =>
  (
    await adminDb
      .select({ type: riskLogs.eventType })
      .from(riskLogs)
      .where(eq(riskLogs.userId, p.id))
  ).map((r) => r.type);
async function notices(p: Person) {
  await backgroundWorkDone();
  return vi
    .mocked(sendSecurityNotice)
    .mock.calls.filter(([to]) => to === p.email)
    .map(([, notice]) => notice);
}
/** The token behind the "This wasn't me" link last emailed. */
async function notMeToken(p: Person): Promise<string> {
  const link = (await notices(p)).filter((n) => n.link).at(-1)!.link!;
  return new URL(link).hash.slice(1);
}
const openLink = (token: string) =>
  call("POST", "/dashboard/security-link", { token });

/** The lost-phone steps up to the new codes, without the last one. */
async function replacePhone(p: Person, recoveryCode: string) {
  const sessionChallenge = await challenge(p);
  const start = await post("mfa/recover", { sessionChallenge, recoveryCode });
  if (start.status !== 200) return { sessionChallenge, start };
  const { setupToken, secret } = start.data;
  const confirmed = await post("mfa/recover/confirm", {
    setupToken,
    code: await appCode(secret),
  });
  expect(confirmed.status).toBe(200);
  return {
    sessionChallenge,
    start,
    setupToken: setupToken as string,
    secret: secret as string,
    codes: confirmed.data.recoveryCodes as string[],
  };
}

beforeAll(async () => {
  await cleanupTenants([OWNER]);
  const seeded = await seedTenant({ adminEmail: OWNER, name: "Notes & Co" });
  tenantId = seeded.tenant.id;
  secretKey = seeded.rawSecret;
  passwordHash = await argon2.hash(PASSWORD, { memoryCost: 1024, timeCost: 2 });
  await adminDb
    .update(tenants)
    .set({ settings: { riskThreshold: 0.99, failOpen: true } })
    .where(eq(tenants.id, tenantId));
});
afterAll(() => cleanupTenants([OWNER]));

describe("turning two-factor on", () => {
  it("needs the password, so a stolen session can't lock the owner out", async () => {
    const p = await newPerson();
    const token = (await login(p)).data.accessToken;
    const without = await post("mfa/setup", {}, token);
    expect(without.status).toBe(400);
    expect(without.error?.message).toMatch(/password/i);
    expect(
      (await post("mfa/setup", { password: "Wrong!12345" }, token)).status
    ).toBe(401);
    expect(
      await adminDb
        .select()
        .from(mfaEnrollments)
        .where(eq(mfaEnrollments.userId, p.id))
    ).toHaveLength(0);
  });

  it("is off until the codes were shown and confirmed", async () => {
    const p = await newPerson();
    const token = (await login(p)).data.accessToken;
    const { data } = await post("mfa/setup", { password: PASSWORD }, token);
    expect(data.qrCodeDataUri).toMatch(/^data:image/);
    const early = await post(
      "mfa/enable",
      { setupToken: data.setupToken },
      token
    );
    expect(early.status).toBe(400);
    const { data: shown } = await post(
      "mfa/confirm",
      { setupToken: data.setupToken, code: await appCode(data.secret) },
      token
    );
    expect(shown.recoveryCodes).toHaveLength(10);
    expect(await row(p)).toMatchObject({ mfaEnabled: false, mfaSecret: null });
    expect(await unusedCodes(p)).toBe(0);
    expect(
      (await post("mfa/enable", { setupToken: data.setupToken }, token)).status
    ).toBe(200);
    expect((await row(p)).mfaEnabled).toBe(true);
    expect((await status(token)).data).toEqual({
      mfaEnabled: true,
      hasPassword: true,
      recoveryCodesLeft: 10,
    });
    expect((await notices(p)).map((n) => n.kind)).toEqual(["two_factor_on"]);
  });

  it("refuses a wrong app code, another person's setup and a second use", async () => {
    const p = await newPerson();
    const other = await newPerson();
    const token = (await login(p)).data.accessToken;
    const otherToken = (await login(other)).data.accessToken;
    const { data } = await post("mfa/setup", { password: PASSWORD }, token);
    const { setupToken } = data;
    expect(
      (await post("mfa/confirm", { setupToken, code: "000000" }, token)).status
    ).toBe(401);
    const code = await appCode(data.secret);
    expect(
      (await post("mfa/confirm", { setupToken, code }, otherToken)).status
    ).toBe(400);
    expect(
      (
        await post(
          "mfa/confirm",
          { setupToken, code: await appCode(data.secret) },
          token
        )
      ).status
    ).toBe(200);
    expect((await post("mfa/enable", { setupToken }, otherToken)).status).toBe(
      400
    );
    const both = await Promise.all(
      [1, 2].map(() => post("mfa/enable", { setupToken }, token))
    );
    expect(both.map((r) => r.status).sort()).toEqual([200, 400]);
  });

  it("can't change the secret of an account that has it on already", async () => {
    // Started twice, finished with the first, then with the second.
    const p = await newPerson();
    const token = (await login(p)).data.accessToken;
    const first = (await post("mfa/setup", { password: PASSWORD }, token)).data;
    await post(
      "mfa/confirm",
      { setupToken: first.setupToken, code: await appCode(first.secret) },
      token
    );
    const [enabled, again] = await Promise.all([
      post("mfa/enable", { setupToken: first.setupToken }, token),
      post("mfa/setup", { password: PASSWORD }, token),
    ]);
    if (enabled.status === 200 && again.status === 200) {
      const { setupToken, secret } = again.data;
      await post(
        "mfa/confirm",
        { setupToken, code: await appCode(secret) },
        token
      );
      expect((await post("mfa/enable", { setupToken }, token)).status).toBe(
        400
      );
    }
    if (enabled.status === 200) {
      const res = await post("mfa/verify", {
        sessionChallenge: await challenge(p),
        code: await appCode(first.secret),
      });
      expect(res.status).toBe(200);
    }
    expect(
      (await post("mfa/setup", { password: PASSWORD }, token)).status
    ).not.toBe(500);
  });

  it("asks people without a password for an emailed code", async () => {
    const p = await newPerson(null);
    // Signed in with Google: the session is made here.
    await adminDb.update(users).set({ passwordHash }).where(eq(users.id, p.id));
    const token = (await login(p)).data.accessToken;
    await adminDb
      .update(users)
      .set({ passwordHash: null })
      .where(eq(users.id, p.id));

    expect((await post("mfa/setup", {}, token)).error?.message).toMatch(
      /email/i
    );
    expect((await post("mfa/email-code", {}, token)).status).toBe(200);
    const emailCode = vi
      .mocked(sendOtpEmail)
      .mock.calls.filter(([to]) => to === p.email)
      .at(-1)![1];
    const wrong = emailCode === "111111" ? "222222" : "111111";
    expect((await post("mfa/setup", { emailCode: wrong }, token)).status).toBe(
      401
    );
    expect((await post("mfa/setup", { emailCode }, token)).status).toBe(200);
    expect((await post("mfa/setup", { emailCode }, token)).status).toBe(401);
  });

  it("doesn't take an emailed code from someone who has a password", async () => {
    const p = await newPerson();
    const token = (await login(p)).data.accessToken;
    expect((await post("mfa/email-code", {}, token)).status).toBe(400);
  });

  it("tells browsers and proxies not to keep the answers", async () => {
    const p = await newPerson();
    const token = (await login(p)).data.accessToken;
    const res = await post("mfa/setup", { password: PASSWORD }, token);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
  });
});

describe("signing in with a recovery code", () => {
  it("works once, emails the owner and says how many are left", async () => {
    const p = await enrolled();
    const res = await post("mfa/verify", {
      sessionChallenge: await challenge(p),
      recoveryCode: p.codes[0].toLowerCase(),
    });
    expect(res.status).toBe(200);
    expect(res.data.recoveryCodesLeft).toBe(9);
    expect((await status(res.data.accessToken)).data.recoveryCodesLeft).toBe(9);
    const again = await post("mfa/verify", {
      sessionChallenge: await challenge(p),
      recoveryCode: p.codes[0],
    });
    expect(again.status).toBe(401);
    expect((await notices(p)).at(-1)).toMatchObject({
      kind: "recovery_code_used",
      codesLeft: 9,
      appName: "Notes & Co",
    });
    expect(await events(p)).toContain("mfa_recovery_code_used");
  });

  it("lets only one of many simultaneous uses through", async () => {
    const p = await enrolled();
    const challenges = await Promise.all(
      [1, 2, 3, 4, 5].map(() => challenge(p))
    );
    const results = await Promise.all(
      challenges.map((sessionChallenge) =>
        post("mfa/verify", { sessionChallenge, recoveryCode: p.codes[0] })
      )
    );
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    expect(await unusedCodes(p)).toBe(9);
  });

  it("gives one answer for wrong, used and no codes at all", async () => {
    const p = await enrolled();
    await post("mfa/verify", {
      sessionChallenge: await challenge(p),
      recoveryCode: p.codes[0],
    });
    const without = await enrolled();
    await adminDb
      .delete(recoveryCodes)
      .where(eq(recoveryCodes.userId, without.id));
    const answers = [];
    for (const [who, recoveryCode] of [
      [p, p.codes[0]],
      [p, "0000-0000-0000-0000-0000-0000"],
      [p, "hello"],
      [without, without.codes[0]],
    ] as const) {
      const { status, error } = await post("mfa/verify", {
        sessionChallenge: await challenge(who),
        recoveryCode,
      });
      answers.push(`${status} ${error?.code} ${error?.message}`);
    }
    expect(new Set(answers).size).toBe(1);
    expect(answers[0]).toMatch(/^401/);
  });

  it("isn't stopped by someone who used up the account's wrong answers", async () => {
    const p = await enrolled();
    const lockedOut = await (async () => {
      for (let i = 0; i < 14; i++) {
        const res = await post("mfa/verify", {
          sessionChallenge: await challenge(p),
          code: String(100000 + i),
        });
        if (res.status === 429) return true;
      }
      return false;
    })();
    expect(lockedOut).toBe(true);
    const res = await post("mfa/verify", {
      sessionChallenge: await challenge(p),
      recoveryCode: p.codes[0],
    });
    expect(res.status).toBe(200);
  });

  it("wrong recovery codes don't use up the account's wrong answers", async () => {
    const p = await enrolled();
    for (let i = 0; i < 12; i++) {
      await post("mfa/verify", {
        sessionChallenge: await challenge(p),
        recoveryCode: "0000-0000-0000-0000-0000-0000",
      });
    }
    const res = await post("mfa/verify", {
      sessionChallenge: await challenge(p),
      code: await appCode(p.secret),
    });
    expect(res.status).toBe(200);
  });

  it("ends a sign-in after five wrong ones", async () => {
    const p = await enrolled();
    const sessionChallenge = await challenge(p);
    for (let i = 0; i < 5; i++) {
      await post("mfa/verify", { sessionChallenge, recoveryCode: "nope" });
    }
    const res = await post("mfa/verify", {
      sessionChallenge,
      recoveryCode: p.codes[0],
    });
    expect(res.status).toBe(401);
    expect(await unusedCodes(p)).toBe(10);
  });

  it("isn't a way around the password or an emailed code", async () => {
    const p = await enrolled();
    expect((await login(p, p.codes[0])).status).toBe(401);
    expect(
      (
        await post("mfa/verify", {
          sessionChallenge: "a".repeat(64),
          recoveryCode: p.codes[0],
        })
      ).status
    ).toBe(401);
    // Two-factor off: the risky sign-in gets an emailed code, nothing else.
    const other = await newPerson();
    await adminDb
      .update(tenants)
      .set({ settings: { riskThreshold: 0, failOpen: true } })
      .where(eq(tenants.id, tenantId));
    const { data } = await login(other);
    await adminDb
      .update(tenants)
      .set({ settings: { riskThreshold: 0.99, failOpen: true } })
      .where(eq(tenants.id, tenantId));
    expect(data.mfaMethod).toBe("email");
    expect(
      (
        await post("mfa/verify", {
          sessionChallenge: data.sessionChallenge,
          recoveryCode: p.codes[0],
        })
      ).status
    ).toBe(401);
  });

  it("takes either a code or a recovery code, not both or neither", async () => {
    const p = await enrolled();
    const sessionChallenge = await challenge(p);
    expect((await post("mfa/verify", { sessionChallenge })).status).toBe(400);
    expect(
      (
        await post("mfa/verify", {
          sessionChallenge,
          code: "123456",
          recoveryCode: p.codes[0],
        })
      ).status
    ).toBe(400);
  });

  it("still works after a password reset, which doesn't turn two-factor off", async () => {
    const p = await enrolled();
    await post("forgot-password", { email: p.email });
    await backgroundWorkDone();
    const otp = vi
      .mocked(sendOtpEmail)
      .mock.calls.filter(([to]) => to === p.email)
      .at(-1)![1];
    const open = await challenge(p);
    expect(
      (
        await post("reset-password", {
          email: p.email,
          otp,
          newPassword: "Another!Secure456",
        })
      ).status
    ).toBe(200);
    expect(
      (
        await post("mfa/verify", {
          sessionChallenge: open,
          recoveryCode: p.codes[0],
        })
      ).status
    ).toBe(401);
    const { data } = await login(p, "Another!Secure456");
    expect(data.mfaRequired).toBe(true);
    expect(
      (
        await post("mfa/verify", {
          sessionChallenge: data.sessionChallenge,
          recoveryCode: p.codes[0],
        })
      ).status
    ).toBe(200);
  });
});

describe("a lost phone", () => {
  it("moves the account to a new phone and ends everything old", async () => {
    const p = await enrolled();
    const other = await challenge(p);
    const moved = await replacePhone(p, p.codes[0]);

    // Nothing has changed yet: the old phone and codes still count.
    expect(await unusedCodes(p)).toBe(10);
    expect((await status(p.token)).status).toBe(200);
    expect((await notices(p)).at(-1)).toMatchObject({
      kind: "phone_replacing",
    });

    const done = await post("mfa/recover/finish", {
      setupToken: moved.setupToken,
    });
    expect(done.status).toBe(200);
    expect((await status(done.data.accessToken)).data.recoveryCodesLeft).toBe(
      10
    );
    expect((await status(p.token)).status).toBe(401);
    expect(
      (
        await post("mfa/verify", {
          sessionChallenge: other,
          code: await appCode(p.secret),
        })
      ).status
    ).toBe(401);
    for (const answer of [
      { code: await appCode(p.secret) },
      { recoveryCode: p.codes[1] },
    ]) {
      expect(
        (
          await post("mfa/verify", {
            sessionChallenge: await challenge(p),
            ...answer,
          })
        ).status
      ).toBe(401);
    }
    expect(
      (
        await post("mfa/verify", {
          sessionChallenge: await challenge(p),
          code: await appCode(moved.secret!),
        })
      ).status
    ).toBe(200);
    expect(
      (
        await post("mfa/verify", {
          sessionChallenge: await challenge(p),
          recoveryCode: moved.codes![0],
        })
      ).status
    ).toBe(200);
    expect((await notices(p)).map((n) => n.kind)).toContain("phone_replaced");
    expect(await events(p)).toEqual(
      expect.arrayContaining(["mfa_phone_replaced", "login_success"])
    );
  });

  it("changes nothing when it is left halfway, and the code still works", async () => {
    const p = await enrolled();
    await replacePhone(p, p.codes[0]);
    expect(
      (
        await post("mfa/verify", {
          sessionChallenge: await challenge(p),
          code: await appCode(p.secret),
        })
      ).status
    ).toBe(200);
    expect(
      (
        await post("mfa/verify", {
          sessionChallenge: await challenge(p),
          recoveryCode: p.codes[0],
        })
      ).status
    ).toBe(200);
  });

  it("can be finished once, by one of two at the same time", async () => {
    const p = await enrolled();
    const [a, b] = [
      await replacePhone(p, p.codes[0]),
      await replacePhone(p, p.codes[1]),
    ];
    const results = await Promise.all(
      [a, a, b, b].map(({ setupToken }) =>
        post("mfa/recover/finish", { setupToken })
      )
    );
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
  });

  it("is refused when the code was used, or the password reset, meanwhile", async () => {
    const p = await enrolled();
    const moved = await replacePhone(p, p.codes[0]);
    await post("mfa/verify", {
      sessionChallenge: await challenge(p),
      recoveryCode: p.codes[0],
    });
    expect(
      (await post("mfa/recover/finish", { setupToken: moved.setupToken }))
        .status
    ).toBe(401);

    const again = await replacePhone(p, p.codes[1]);
    await post("forgot-password", { email: p.email });
    await backgroundWorkDone();
    const otp = vi
      .mocked(sendOtpEmail)
      .mock.calls.filter(([to]) => to === p.email)
      .at(-1)![1];
    await post("reset-password", {
      email: p.email,
      otp,
      newPassword: "Another!Secure456",
    });
    expect(
      (await post("mfa/recover/finish", { setupToken: again.setupToken }))
        .status
    ).toBe(401);
    expect((await row(p)).mfaEnabled).toBe(true);
  });

  it("can't skip the new phone's code or the last step", async () => {
    const p = await enrolled();
    const { data } = await post("mfa/recover", {
      sessionChallenge: await challenge(p),
      recoveryCode: p.codes[0],
    });
    expect(
      (await post("mfa/recover/finish", { setupToken: data.setupToken })).status
    ).toBe(401);
    // The setup of a lost phone isn't one a session can finish, and the other way round.
    expect(
      (await post("mfa/enable", { setupToken: data.setupToken }, p.token))
        .status
    ).toBe(400);
  });

  it("doesn't go on when the owner can't be told", async () => {
    const p = await enrolled();
    await backgroundWorkDone();
    vi.mocked(sendSecurityNotice).mockRejectedValueOnce(
      new Error("mail is down")
    );
    const sessionChallenge = await challenge(p);
    const res = await post("mfa/recover", {
      sessionChallenge,
      recoveryCode: p.codes[0],
    });
    expect(res.status).toBe(503);
    expect(res.data?.secret).toBeUndefined();
    // Trying again works, and emails again.
    expect(
      (
        await post("mfa/recover", {
          sessionChallenge,
          recoveryCode: p.codes[0],
        })
      ).status
    ).toBe(200);
  });

  it("emails once per code, however often it is started", async () => {
    const p = await enrolled();
    for (let i = 0; i < 3; i++) {
      await post("mfa/recover", {
        sessionChallenge: await challenge(p),
        recoveryCode: p.codes[0],
      });
    }
    expect(
      (await notices(p)).filter((n) => n.kind === "phone_replacing")
    ).toHaveLength(1);
  });
});

describe("changing two-factor in settings", () => {
  it("needs the password and an app code, never a recovery code", async () => {
    const p = await enrolled();
    for (const path of ["mfa/disable", "mfa/recovery-codes"]) {
      for (const proof of [
        { code: await appCode(p.secret) },
        { password: PASSWORD },
        { password: PASSWORD, code: p.codes[0] },
        { password: PASSWORD, recoveryCode: p.codes[0] },
      ]) {
        expect(
          (await post(path, proof, p.token)).status,
          path
        ).toBeGreaterThanOrEqual(400);
      }
      expect(
        (
          await post(
            path,
            { password: "Wrong!12345", code: await appCode(p.secret) },
            p.token
          )
        ).status
      ).toBe(401);
    }
    expect((await row(p)).mfaEnabled).toBe(true);
    expect(await unusedCodes(p)).toBe(10);
  });

  it("keeps the old codes until the new ones are confirmed", async () => {
    const p = await enrolled();
    const { status: s, data } = await post(
      "mfa/recovery-codes",
      { password: PASSWORD, code: await appCode(p.secret) },
      p.token
    );
    expect(s).toBe(200);
    expect(data.recoveryCodes).toHaveLength(10);
    const use = async (recoveryCode: string) =>
      (
        await post("mfa/verify", {
          sessionChallenge: await challenge(p),
          recoveryCode,
        })
      ).status;
    expect(await use(p.codes[0])).toBe(200);
    expect(await use(data.recoveryCodes[0])).toBe(401);
    expect(
      (await post("mfa/enable", { setupToken: data.setupToken }, p.token))
        .status
    ).toBe(200);
    expect(await use(p.codes[1])).toBe(401);
    expect(await use(data.recoveryCodes[0])).toBe(200);
    expect(
      (
        await post("mfa/verify", {
          sessionChallenge: await challenge(p),
          code: await appCode(p.secret),
        })
      ).status
    ).toBe(200);
    expect((await notices(p)).map((n) => n.kind)).toContain("codes_renewed");
  });

  it("removes the codes when two-factor is turned off", async () => {
    const p = await enrolled();
    const pending = (
      await post(
        "mfa/recovery-codes",
        { password: PASSWORD, code: await appCode(p.secret) },
        p.token
      )
    ).data;
    expect(
      (
        await post(
          "mfa/disable",
          { password: PASSWORD, code: await appCode(p.secret) },
          p.token
        )
      ).status
    ).toBe(200);
    expect(await row(p)).toMatchObject({ mfaEnabled: false, mfaSecret: null });
    expect(
      await adminDb
        .select()
        .from(recoveryCodes)
        .where(eq(recoveryCodes.userId, p.id))
    ).toHaveLength(0);
    expect(
      (await post("mfa/enable", { setupToken: pending.setupToken }, p.token))
        .status
    ).toBe(400);
    expect((await notices(p)).at(-1)?.kind).toBe("two_factor_off");
  });

  it("also protects accounts that turned it on before there were codes", async () => {
    const p = await newPerson();
    const token = (await login(p)).data.accessToken;
    const secret = generateSecret();
    await adminDb
      .update(users)
      .set({ mfaEnabled: true, mfaSecret: encryptMfaSecret(secret) })
      .where(eq(users.id, p.id));
    expect((await status(token)).data.recoveryCodesLeft).toBe(0);
    const { data } = await post(
      "mfa/recovery-codes",
      { password: PASSWORD, code: await appCode(secret) },
      token
    );
    expect(
      (await post("mfa/enable", { setupToken: data.setupToken }, token)).status
    ).toBe(200);
    expect((await status(token)).data.recoveryCodesLeft).toBe(10);
  });
});

describe("“This wasn't me”", () => {
  it("freezes the account for everyone, whoever has the phone", async () => {
    const p = await enrolled();
    const moved = await replacePhone(p, p.codes[0]);
    const thief = (
      await post("mfa/recover/finish", { setupToken: moved.setupToken })
    ).data;
    const openSignIn = await challenge(p);

    await listen(tenantId);
    const token = await notMeToken(p);
    expect((await openLink(token)).data).toEqual({
      result: "frozen",
      kind: "user",
    });
    expect((await heardOf(p.id)).map(({ type }) => type)).toEqual([
      "user.frozen",
    ]);

    expect((await status(thief.accessToken)).status).toBe(401);
    expect(
      (await post("refresh", { refreshToken: thief.refreshToken })).status
    ).toBe(401);
    expect(
      (
        await post("mfa/verify", {
          sessionChallenge: openSignIn,
          code: await appCode(moved.secret!),
        })
      ).status
    ).toBe(401);
    const refused = await login(p);
    expect(refused.status).toBe(403);
    expect(refused.error?.code).toBe("ACCOUNT_FROZEN");
    // Only someone with the password learns about it.
    expect((await login(p, "Wrong!12345")).status).toBe(401);
    expect(await events(p)).toContain("account_frozen");
    // Once.
    expect((await openLink(token)).status).toBe(401);
  });

  it("stops a phone replacement before it is finished", async () => {
    const p = await enrolled();
    const moved = await replacePhone(p, p.codes[0]);
    expect((await openLink(await notMeToken(p))).status).toBe(200);
    expect(
      (await post("mfa/recover/finish", { setupToken: moved.setupToken }))
        .status
    ).toBeGreaterThanOrEqual(400);
    expect((await row(p)).mfaSecret).toBeTruthy();
  });

  it("stays frozen after a password reset", async () => {
    const p = await enrolled();
    await replacePhone(p, p.codes[0]);
    await openLink(await notMeToken(p));
    await redis.del(...(await redis.keys("ratelimit:*")), "x");
    await post("forgot-password", { email: p.email });
    await backgroundWorkDone();
    const otp = vi
      .mocked(sendOtpEmail)
      .mock.calls.filter(([to]) => to === p.email)
      .at(-1)![1];
    await post("reset-password", {
      email: p.email,
      otp,
      newPassword: "Another!Secure456",
    });
    expect((await login(p, "Another!Secure456")).status).toBe(403);
  });

  it("works for 72 hours and only with the exact link", async () => {
    const p = await enrolled();
    await replacePhone(p, p.codes[0]);
    const token = await notMeToken(p);
    expect((await openLink("a".repeat(64))).status).toBe(401);
    const [link] = await adminDb
      .select()
      .from(otpTokens)
      .where(
        and(eq(otpTokens.userId, p.id), eq(otpTokens.type, "security_freeze"))
      );
    const hours = (link.expiresAt.getTime() - Date.now()) / 3_600_000;
    expect(hours).toBeGreaterThan(71.9);
    expect(hours).toBeLessThanOrEqual(72);
    expect(link.tokenHash).not.toContain(token);
    await adminDb
      .update(otpTokens)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(otpTokens.id, link.id));
    expect((await openLink(token)).status).toBe(401);
    expect(
      (
        await adminDb
          .select()
          .from(sessions)
          .where(and(eq(sessions.userId, p.id), eq(sessions.isRevoked, false)))
      ).length
    ).toBeGreaterThan(0);
  });
});
