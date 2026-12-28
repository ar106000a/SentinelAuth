// A two-factor code has only a million values, so what protects an account is
// how many of them can be tried. These are the limits on one account, wherever
// the guesses come from and however many sign-ins they are spread over.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import argon2 from "argon2";
import { randomUUID } from "crypto";
import { and, eq } from "drizzle-orm";
import { generateSecret } from "otplib";
import app from "../index.js";
import { adminDb } from "../db/index.js";
import { otpTokens, riskLogs, tenants, users } from "../db/schema/index.js";
import { sendOtpEmail } from "../services/email.service.js";
import { backgroundWorkDone } from "../lib/background.js";
import { encryptMfaSecret, sha256 } from "../utils/crypto.js";
import { cleanupTenants, seedTenant } from "./utils/seed.js";
import { generate } from "./utils/totp.js";

vi.mock("../services/email.service.js", () => ({
  sendOtpEmail: vi.fn().mockResolvedValue(undefined),
  sendSecurityNotice: vi.fn().mockResolvedValue(undefined),
}));

const OWNER = "mfa-guessing@sentineltest.com";
const PASSWORD = "SecurePassword!123";
const NEW_PASSWORD = "AnotherSecure!456";

let tenantId: string;
let secretKey: string;
let passwordHash: string;

interface Account {
  id: string;
  email: string;
  /** The authenticator app's secret, or null when codes are emailed. */
  secret: string;
}

async function createAccount(codes: "authenticator" | "emailed") {
  const secret = generateSecret();
  const enrolled = codes === "authenticator";
  const [user] = await adminDb
    .insert(users)
    .values({
      tenantId,
      email: `guess-${randomUUID()}@example.com`,
      passwordHash,
      isVerified: true,
      mfaEnabled: enrolled,
      mfaSecret: enrolled ? encryptMfaSecret(secret) : null,
    })
    .returning({ id: users.id, email: users.email });
  return { ...user, secret };
}

const post = (path: string, body: object, headers: object = {}) =>
  app.fetch(
    new Request(`http://localhost/api/auth/${path}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${secretKey}`,
        ...headers,
      },
      body: JSON.stringify(body),
    })
  );

/** The first step of a sign-in: the right password. */
const enterPassword = (account: Account, password = PASSWORD) =>
  post("login", { email: account.email, password });

/** Starts a sign-in and returns the challenge its code has to go with. */
async function startSignIn(account: Account): Promise<string> {
  const res = await enterPassword(account);
  expect(res.status).toBe(200);
  const { data } = (await res.json()) as { data: { sessionChallenge: string } };
  return data.sessionChallenge;
}

const enterCode = (sessionChallenge: string, code: string) =>
  post("mfa/verify", { sessionChallenge, code });

const askForAnother = (sessionChallenge: string) =>
  post("mfa/resend", { sessionChallenge });

const openSignIn = (sessionChallenge: string) =>
  eq(otpTokens.tokenHash, sha256(sessionChallenge));

/** Minutes until a sign-in can't be finished any more. */
async function minutesLeft(sessionChallenge: string): Promise<number> {
  const [{ expiresAt }] = await adminDb
    .select({ expiresAt: otpTokens.expiresAt })
    .from(otpTokens)
    .where(openSignIn(sessionChallenge));
  return (expiresAt.getTime() - Date.now()) / 60_000;
}

const expireIn = (sessionChallenge: string, seconds: number) =>
  adminDb
    .update(otpTokens)
    .set({ expiresAt: new Date(Date.now() + seconds * 1000) })
    .where(openSignIn(sessionChallenge));

/** Signs in completely and returns the access token. */
async function signIn(account: Account, code: string): Promise<string> {
  const res = await enterCode(await startSignIn(account), code);
  expect(res.status).toBe(200);
  const { data } = (await res.json()) as { data: { accessToken: string } };
  return data.accessToken;
}

const turnOff = (accessToken: string, password: string, code: string) =>
  post("mfa/disable", { password, code }, { "X-User-Token": accessToken });

/** What the authenticator app shows now, or `steps` codes later. */
const appCode = (account: Account, steps = 0) =>
  generate({
    secret: account.secret,
    epoch: Math.floor(Date.now() / 1000) + steps * 30,
  });

const codesEmailedTo = (account: Account): string[] =>
  vi
    .mocked(sendOtpEmail)
    .mock.calls.filter(([to]) => to === account.email)
    .map(([, code]) => code);

/** Codes that are wrong now and stay wrong during the test. */
async function wrongCodes(account: Account, amount: number) {
  const right = await Promise.all(
    [-2, -1, 0, 1, 2, 3].map((steps) => appCode(account, steps))
  );
  right.push(...codesEmailedTo(account));
  const wrong: string[] = [];
  for (let code = 100_000; wrong.length < amount; code++) {
    if (!right.includes(String(code))) wrong.push(String(code));
  }
  return wrong;
}

async function guessWrong(account: Account, times: number) {
  for (const code of await wrongCodes(account, times)) {
    const res = await enterCode(await startSignIn(account), code);
    expect(res.status).toBe(401);
  }
}

async function resetPassword(account: Account) {
  await post("forgot-password", { email: account.email });
  await backgroundWorkDone();
  const res = await post("reset-password", {
    email: account.email,
    otp: codesEmailedTo(account).at(-1),
    newPassword: NEW_PASSWORD,
  });
  expect(res.status).toBe(200);
}

const logged = async (account: Account, eventType: string) =>
  (
    await adminDb
      .select({ id: riskLogs.id })
      .from(riskLogs)
      .where(
        and(eq(riskLogs.userId, account.id), eq(riskLogs.eventType, eventType))
      )
  ).length;

beforeAll(async () => {
  await cleanupTenants([OWNER]);
  const seeded = await seedTenant({ adminEmail: OWNER });
  tenantId = seeded.tenant.id;
  secretKey = seeded.rawSecret;
  // Quick to check: these tests sign in a lot.
  passwordHash = await argon2.hash(PASSWORD, { memoryCost: 1024, timeCost: 2 });
  // Every sign-in needs a code.
  await adminDb
    .update(tenants)
    .set({ settings: { riskThreshold: 0, failOpen: true } })
    .where(eq(tenants.id, tenantId));
});

afterAll(async () => {
  await cleanupTenants([OWNER]);
});

describe("guessing the code of a sign-in", () => {
  it("stops after 10 wrong codes, each from a new sign-in, even for the right one", async () => {
    const account = await createAccount("authenticator");
    await guessWrong(account, 10);

    const res = await enterCode(
      await startSignIn(account),
      await appCode(account)
    );
    expect(res.status).toBe(429);
    expect(Number(res.headers.get("Retry-After"))).toBeGreaterThan(60);
  });

  it("checks no more than 10 when they are all sent at once", async () => {
    const account = await createAccount("authenticator");
    const challenges = await Promise.all(
      Array.from({ length: 8 }, () => startSignIn(account))
    );
    const wrong = await wrongCodes(account, 40);
    await Promise.all(
      wrong.map((code, i) => enterCode(challenges[i % 8], code))
    );

    expect(await logged(account, "mfa_failed")).toBe(10);
  });

  it("doesn't count right codes", async () => {
    const account = await createAccount("authenticator");
    await guessWrong(account, 9);
    await signIn(account, await appCode(account));
    await signIn(account, await appCode(account, 1));

    await guessWrong(account, 1);
  });

  it("doesn't touch other accounts", async () => {
    await guessWrong(await createAccount("authenticator"), 10);

    const someoneElse = await createAccount("authenticator");
    await signIn(someoneElse, await appCode(someoneElse));
  });

  it("starts over once the owner has a new password", async () => {
    const account = await createAccount("authenticator");
    await guessWrong(account, 10);
    await resetPassword(account);

    const res = await enterPassword(account, NEW_PASSWORD);
    const { data } = (await res.json()) as {
      data: { sessionChallenge: string };
    };
    const code = await appCode(account);
    expect((await enterCode(data.sessionChallenge, code)).status).toBe(200);
  });
});

describe("an authenticator code", () => {
  it("signs in once; the next one is needed for another sign-in", async () => {
    const account = await createAccount("authenticator");
    const code = await appCode(account);
    await signIn(account, code);

    const again = await enterCode(await startSignIn(account), code);
    expect(again.status).toBe(401);
    await signIn(account, await appCode(account, 1));
  });

  it("can't sign in and then also turn two-factor off", async () => {
    const account = await createAccount("authenticator");
    const code = await appCode(account);
    const accessToken = await signIn(account, code);

    expect((await turnOff(accessToken, PASSWORD, code)).status).toBe(401);
    const next = await appCode(account, 1);
    expect((await turnOff(accessToken, PASSWORD, next)).status).toBe(200);
  });
});

describe("turning two-factor off with a stolen session", () => {
  it("stops after 10 wrong passwords, even for the right one", async () => {
    const account = await createAccount("authenticator");
    const accessToken = await signIn(account, await appCode(account));
    const code = await appCode(account, 1);
    for (let i = 0; i < 10; i++) {
      expect((await turnOff(accessToken, `guess-${i}`, code)).status).toBe(401);
    }

    expect((await turnOff(accessToken, PASSWORD, code)).status).toBe(429);
  });
});

describe("an emailed code", () => {
  it("finishes only the sign-in it was sent for", async () => {
    const account = await createAccount("emailed");
    const mine = await startSignIn(account);
    const someoneElses = await startSignIn(account);
    const [myCode] = codesEmailedTo(account);

    expect((await enterCode(someoneElses, myCode)).status).toBe(401);
    expect((await enterCode(mine, myCode)).status).toBe(200);
  });

  it("is sent 5 times at once at most, and the last one still works", async () => {
    const account = await createAccount("emailed");
    let challenge = "";
    for (let i = 0; i < 5; i++) challenge = await startSignIn(account);

    const refused = await enterPassword(account);
    expect(refused.status).toBe(429);
    expect(Number(refused.headers.get("Retry-After"))).toBeGreaterThan(60);
    const codes = codesEmailedTo(account);
    expect(codes).toHaveLength(5);
    expect((await enterCode(challenge, codes[4])).status).toBe(200);
  });
});

describe("asking for another emailed code", () => {
  it.each(["first", "second"])(
    "sends one for the same sign-in, and the %s one works",
    async (which) => {
      const account = await createAccount("emailed");
      const challenge = await startSignIn(account);

      expect((await askForAnother(challenge)).status).toBe(200);
      const codes = codesEmailedTo(account);
      expect(codes).toHaveLength(2);
      const code = codes[which === "first" ? 0 : 1];
      expect((await enterCode(challenge, code)).status).toBe(200);
    }
  );

  it("keeps the sign-in open for as long as the email says the code works", async () => {
    const challenge = await startSignIn(await createAccount("emailed"));
    expect(await minutesLeft(challenge)).toBeGreaterThan(9);

    await expireIn(challenge, 30);
    expect((await askForAnother(challenge)).status).toBe(200);
    expect(await minutesLeft(challenge)).toBeGreaterThan(9);
  });

  it("works twice for one sign-in, also when asked all at once", async () => {
    const account = await createAccount("emailed");
    const challenge = await startSignIn(account);

    const answers = await Promise.all(
      Array.from({ length: 4 }, () => askForAnother(challenge))
    );
    expect(answers.map(({ status }) => status).sort()).toEqual([
      200, 200, 429, 429,
    ]);
    expect(codesEmailedTo(account)).toHaveLength(3);
    expect((await askForAnother(await startSignIn(account))).status).toBe(200);
  });

  it("counts towards the 5 codes an account is sent at once", async () => {
    const account = await createAccount("emailed");
    let challenge = "";
    for (let i = 0; i < 4; i++) challenge = await startSignIn(account);

    expect((await askForAnother(challenge)).status).toBe(200);
    expect((await askForAnother(challenge)).status).toBe(429);
    expect(codesEmailedTo(account)).toHaveLength(5);
  });

  it("gives no new tries", async () => {
    const account = await createAccount("emailed");
    const challenge = await startSignIn(account);
    const wrong = await wrongCodes(account, 5);
    for (const code of wrong.slice(0, 4)) await enterCode(challenge, code);
    expect((await askForAnother(challenge)).status).toBe(200);
    // The new code could be the wrong one we picked: one in a million.
    await enterCode(challenge, wrong[4]);

    const code = codesEmailedTo(account)[1];
    expect((await enterCode(challenge, code)).status).toBe(401);
    expect((await askForAnother(challenge)).status).toBe(401);
  });

  it("isn't possible with an authenticator app", async () => {
    const account = await createAccount("authenticator");
    const res = await askForAnother(await startSignIn(account));
    expect(res.status).toBe(400);
    expect(codesEmailedTo(account)).toHaveLength(0);
  });

  it("isn't possible for a sign-in that is finished, expired or unknown", async () => {
    const account = await createAccount("emailed");
    const finished = await startSignIn(account);
    await enterCode(finished, codesEmailedTo(account)[0]);
    const expired = await startSignIn(account);
    await expireIn(expired, -1);

    for (const challenge of [finished, expired, "0".repeat(64)]) {
      expect((await askForAnother(challenge)).status).toBe(401);
    }
    expect(codesEmailedTo(account)).toHaveLength(2);
  });

  it("doesn't use one up when the email can't be sent", async () => {
    const account = await createAccount("emailed");
    const challenge = await startSignIn(account);
    vi.mocked(sendOtpEmail).mockRejectedValueOnce(new Error("no connection"));
    expect((await askForAnother(challenge)).status).toBe(500);

    expect((await askForAnother(challenge)).status).toBe(200);
    expect((await askForAnother(challenge)).status).toBe(200);
  });
});

describe("a sign-in started before a password reset", () => {
  it.each(["authenticator", "emailed"] as const)(
    "can't be finished after it (%s code)",
    async (codes) => {
      const account = await createAccount(codes);
      const challenge = await startSignIn(account);
      const code =
        codes === "emailed"
          ? codesEmailedTo(account)[0]
          : await appCode(account);
      await resetPassword(account);

      expect((await enterCode(challenge, code)).status).toBe(401);
      expect((await askForAnother(challenge)).status).toBe(401);
    }
  );
});
