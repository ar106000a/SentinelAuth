// The fixed rule behind "a new browser after several wrong passwords always
// asks for a code", whatever the risk score says.
import {
  describe,
  it,
  expect,
  beforeAll,
  beforeEach,
  afterAll,
  vi,
} from "vitest";
import { randomUUID } from "crypto";
import axios from "axios";
import { and, desc, eq } from "drizzle-orm";
import app from "../index.js";
import { adminDb } from "../db/index.js";
import {
  deviceFingerprints,
  riskLogs,
  tenants,
  users,
} from "../db/schema/index.js";
import { cleanupTenants, seedTenant } from "./utils/seed.js";
import { hashPassword } from "../utils/crypto.js";
import { getRiskScore } from "../services/risk.service.js";
import { sendOtpEmail } from "../services/email.service.js";
import { getAnalyticsOverview } from "../services/analytics-overview.service.js";

vi.mock("../services/email.service.js", () => ({
  sendOtpEmail: vi.fn().mockResolvedValue(undefined),
  sendSecurityNotice: vi.fn().mockResolvedValue(undefined),
}));

const TENANT_EMAIL = "new-browser-rule@sentineltest.com";
const PASSWORD = "SecurePass!123";
const KNOWN = "known-browser";
const REASON = "wrong_passwords_new_device";

// What the model gives these sign-ins (ai/model/sentinel.ubj, 2026-12-23),
// with 4 or more wrong passwords, at the account's usual hour and place.
const ESTABLISHED_SCORE = 0.542;
const FRESH_SCORE = 0.814;

let tenantId: string;
let secretKey: string;
let passwordHash: string;

interface Account {
  id: string;
  email: string;
}

/** An account that has signed in for weeks, always from KNOWN. */
async function established(): Promise<Account> {
  const account = await fresh();
  await adminDb
    .update(users)
    .set({
      lastLoginAt: new Date(Date.now() - 24 * 60 * 60 * 1000),
      loginHourProfile: new Array(24).fill(5),
    })
    .where(eq(users.id, account.id));
  await adminDb
    .insert(deviceFingerprints)
    .values({ tenantId, userId: account.id, fingerprintHash: KNOWN });
  return account;
}

/** A confirmed account that has never signed in. */
async function fresh(isVerified = true): Promise<Account> {
  const [user] = await adminDb
    .insert(users)
    .values({
      tenantId,
      email: `rule-${randomUUID()}@example.com`,
      passwordHash,
      isVerified,
    })
    .returning({ id: users.id, email: users.email });
  return user;
}

const post = (path: string, body: object) =>
  app.fetch(
    new Request(`http://localhost/api/auth/${path}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${secretKey}`,
      },
      body: JSON.stringify(body),
    })
  );

async function wrongPasswords(account: Account, times: number) {
  for (let i = 0; i < times; i++) {
    const res = await post("login", {
      email: account.email,
      password: `wrong-${i}`,
      fingerprint: "guessing-browser",
    });
    expect(res.status).toBe(401);
  }
}

/** Signs in with the right password. */
async function signIn(account: Account, fingerprint?: string) {
  const res = await post("login", {
    email: account.email,
    password: PASSWORD,
    ...(fingerprint === undefined ? {} : { fingerprint }),
  });
  expect(res.status).toBe(200);
  const { data } = (await res.json()) as {
    data: { mfaRequired: boolean; sessionChallenge?: string };
  };
  return data;
}

const lastCode = () => vi.mocked(sendOtpEmail).mock.lastCall![1];

/** Enters an emailed code, as the SDK does: without a fingerprint. */
const enterCode = (sessionChallenge: string, code = lastCode()) =>
  post("mfa/verify", { sessionChallenge, code });

async function latest(account: Account, eventType: string) {
  const [row] = await adminDb
    .select()
    .from(riskLogs)
    .where(
      and(eq(riskLogs.userId, account.id), eq(riskLogs.eventType, eventType))
    )
    .orderBy(desc(riskLogs.createdAt))
    .limit(1);
  return row && { ...row, features: row.features as Record<string, unknown> };
}

async function savedBrowsers(account: Account) {
  const rows = await adminDb
    .select({ hash: deviceFingerprints.fingerprintHash })
    .from(deviceFingerprints)
    .where(eq(deviceFingerprints.userId, account.id));
  return rows.map((r) => r.hash).sort();
}

const setRiskThreshold = (riskThreshold: number) =>
  adminDb
    .update(tenants)
    .set({ settings: { riskThreshold, failOpen: true } })
    .where(eq(tenants.id, tenantId));

const score = (value: number) =>
  vi.mocked(getRiskScore).mockResolvedValue(value);

beforeAll(async () => {
  await cleanupTenants([TENANT_EMAIL]);
  const seeded = await seedTenant({ adminEmail: TENANT_EMAIL });
  tenantId = seeded.tenant.id;
  secretKey = seeded.rawSecret;
  passwordHash = await hashPassword(PASSWORD);
});

beforeEach(async () => {
  await setRiskThreshold(0.7);
  score(ESTABLISHED_SCORE);
});

afterAll(async () => {
  await cleanupTenants([TENANT_EMAIL]);
});

describe("a new browser after several wrong passwords", () => {
  it("asks an established account for a code, though its score is under the limit", async () => {
    const account = await established();
    await wrongPasswords(account, 4);

    expect((await signIn(account, "new-browser")).mfaRequired).toBe(true);

    const log = await latest(account, "mfa_triggered");
    expect(log.features.mfa_reason).toBe(REASON);
    expect(log.riskScore).toBeCloseTo(ESTABLISHED_SCORE);
  });

  it("asks a fresh account for a code, and gives the same reason", async () => {
    score(FRESH_SCORE);
    const account = await fresh();
    await wrongPasswords(account, 4);

    expect((await signIn(account, "new-browser")).mfaRequired).toBe(true);
    expect((await latest(account, "mfa_triggered")).features.mfa_reason).toBe(
      REASON
    );
  });

  it("leaves 3 wrong passwords to the score", async () => {
    const account = await established();
    await wrongPasswords(account, 3);
    expect((await signIn(account, "new-browser")).mfaRequired).toBe(false);

    score(0.95);
    const other = await established();
    await wrongPasswords(other, 3);
    expect((await signIn(other, "new-browser")).mfaRequired).toBe(true);
    expect((await latest(other, "mfa_triggered")).features.mfa_reason).toBe(
      "risk_threshold"
    );
  });

  it("does not ask someone who mistyped on their own browser", async () => {
    score(0.139);
    const account = await established();
    await wrongPasswords(account, 6);
    expect((await signIn(account, KNOWN)).mfaRequired).toBe(false);
  });

  it.each([undefined, ""])(
    "treats a missing fingerprint (%j) as a new browser",
    async (fingerprint) => {
      const account = await established();
      await wrongPasswords(account, 4);
      expect((await signIn(account, fingerprint)).mfaRequired).toBe(true);
      expect((await latest(account, "mfa_triggered")).features.mfa_reason).toBe(
        REASON
      );
      // Only this rule reads it that way: the model gets what it always got.
      expect(vi.mocked(getRiskScore).mock.lastCall![0].is_new_device).toBe(0);
    }
  );

  it("does not ask for a missing fingerprint alone", async () => {
    const account = await established();
    await wrongPasswords(account, 3);
    expect((await signIn(account)).mfaRequired).toBe(false);
  });

  it("asks even when the app set the highest limit", async () => {
    await setRiskThreshold(1);
    const account = await established();
    await wrongPasswords(account, 4);
    expect((await signIn(account, "new-browser")).mfaRequired).toBe(true);
  });

  it("asks while the scoring service is down", async () => {
    const real = await vi.importActual<
      typeof import("../services/risk.service.js")
    >("../services/risk.service.js");
    vi.mocked(getRiskScore).mockImplementation(real.getRiskScore);
    const down = vi
      .spyOn(axios, "post")
      .mockRejectedValue(new Error("connect ECONNREFUSED"));
    try {
      const account = await established();
      await wrongPasswords(account, 4);
      expect((await signIn(account, "new-browser")).mfaRequired).toBe(true);
      const log = await latest(account, "mfa_triggered");
      expect(log.features.mfa_reason).toBe(REASON);
      expect(log.features.score_source).toBe("fallback");
      expect(log.riskScore).toBeCloseTo(0.5);
    } finally {
      down.mockRestore();
    }
  });

  it("does not count sign-ins from before the email was confirmed", async () => {
    const account = await fresh(false);
    for (let i = 0; i < 5; i++) {
      const res = await post("login", {
        email: account.email,
        password: PASSWORD,
      });
      expect(res.status).toBe(403);
    }
    await adminDb
      .update(users)
      .set({ isVerified: true, passwordHash })
      .where(eq(users.id, account.id));
    expect((await signIn(account, "new-browser")).mfaRequired).toBe(false);
  });

  it("does not count wrong passwords older than an hour", async () => {
    const account = await established();
    await wrongPasswords(account, 4);
    await adminDb
      .update(riskLogs)
      .set({ createdAt: new Date(Date.now() - 61 * 60 * 1000) })
      .where(eq(riskLogs.userId, account.id));
    expect((await signIn(account, "new-browser")).mfaRequired).toBe(false);
  });

  it("shows the reason on the overview", async () => {
    const before = await getAnalyticsOverview(tenantId, 7);
    const countOf = (o: typeof before) =>
      o.mfaReasons.find((r) => r.reason === REASON)?.count ?? 0;
    const account = await established();
    await wrongPasswords(account, 4);
    await signIn(account, "new-browser");
    const after = await getAnalyticsOverview(tenantId, 7);
    expect(countOf(after)).toBe(countOf(before) + 1);
  });
});

describe("a browser is known only once the sign-in is complete", () => {
  it("asks again when the same browser tries again without entering the code", async () => {
    const account = await established();
    await wrongPasswords(account, 4);
    for (let i = 0; i < 3; i++) {
      expect((await signIn(account, "new-browser")).mfaRequired).toBe(true);
      // The score must keep seeing a new browser too.
      expect(vi.mocked(getRiskScore).mock.lastCall![0].is_new_device).toBe(1);
    }
    expect(await savedBrowsers(account)).toEqual([KNOWN]);
  });

  it("does not save the browser after a wrong code", async () => {
    const account = await established();
    await wrongPasswords(account, 4);
    const { sessionChallenge } = await signIn(account, "new-browser");
    const res = await post("mfa/verify", { sessionChallenge, code: "000000" });
    expect(res.status).toBe(401);
    expect(await savedBrowsers(account)).toEqual([KNOWN]);
  });

  it("saves the browser once the code is entered, and then stops asking", async () => {
    const account = await established();
    await wrongPasswords(account, 4);
    const { sessionChallenge } = await signIn(account, "new-browser");
    expect((await enterCode(sessionChallenge!)).status).toBe(200);
    expect(await savedBrowsers(account)).toEqual([KNOWN, "new-browser"]);
    expect((await signIn(account, "new-browser")).mfaRequired).toBe(false);
  });

  it("saves the browser of the sign-in the code was for, not a later one", async () => {
    const account = await established();
    await wrongPasswords(account, 4);
    const owner = await signIn(account, "owner-browser");
    const ownersCode = lastCode();
    score(0.6);
    // Someone else with the password asks for a code meanwhile.
    await signIn(account, "attacker-browser");
    expect((await enterCode(owner.sessionChallenge!, ownersCode)).status).toBe(
      200
    );

    expect(await savedBrowsers(account)).toEqual([KNOWN, "owner-browser"]);
    const done = await latest(account, "login_success");
    expect(done.features.fingerprint).toBe("owner-browser");
    expect(done.riskScore).toBeCloseTo(ESTABLISHED_SCORE);
  });

  it("saves the browser right away when no code is asked", async () => {
    const account = await established();
    expect((await signIn(account, "new-browser")).mfaRequired).toBe(false);
    expect(await savedBrowsers(account)).toEqual([KNOWN, "new-browser"]);
  });
});
