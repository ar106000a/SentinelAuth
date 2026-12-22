import {
  afterAll,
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
import { otpTokens, tenants, users } from "../db/schema/index.js";
import { isPasswordPwned } from "../services/hibp.service.js";
import { redis } from "../lib/redis.js";
import { cleanupTenants, seedTenant } from "./utils/seed.js";

const mail = vi.hoisted(() => ({
  sendOtpEmail:
    vi.fn<(to: string, otp: string, purpose: string) => Promise<void>>(),
}));
vi.mock("../services/email.service.js", () => mail);

const STRANGER = "Stranger!Password1";
const OWNER = "Owner!Password-22";
const run = Date.now();

interface Reply {
  status: number;
  code?: string;
  message: string;
}

async function send(
  path: string,
  body: Record<string, unknown>,
  secret?: string
): Promise<Reply> {
  const res = await app.fetch(
    new Request(`http://localhost${path}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(secret && { Authorization: `Bearer ${secret}` }),
      },
      body: JSON.stringify(body),
    })
  );
  const json = (await res.json()) as {
    data?: { message?: string };
    error?: { code: string; message: string };
  };
  return {
    status: res.status,
    code: json.error?.code,
    message: json.error?.message ?? json.data?.message ?? "",
  };
}

/** Codes emailed to an address, oldest first. */
const codes = (email: string) =>
  mail.sendOtpEmail.mock.calls.filter(([to]) => to === email).map((c) => c[1]);
const lastCode = (email: string) => codes(email).at(-1)!;

let secret: string;
const APP_ADMIN = `resend-app-${run}@sentineltest.com`;
const created: string[] = [APP_ADMIN];

beforeAll(async () => {
  const { rawSecret } = await seedTenant({
    adminEmail: APP_ADMIN,
    isVerified: true,
  });
  secret = rawSecret;
});
beforeEach(() => {
  mail.sendOtpEmail.mockReset().mockResolvedValue(undefined);
  vi.mocked(isPasswordPwned).mockReset().mockResolvedValue(false);
});
afterAll(async () => {
  await cleanupTenants(created);
});

/**
 * The same rules hold for an app's users and for our own customers, so every
 * case runs against both.
 */
const sides = [
  {
    side: "an app's user",
    register: (email: string, password: string) =>
      send("/api/auth/register", { email, password }, secret),
    login: (email: string, password: string) =>
      send("/api/auth/login", { email, password }, secret),
    verify: (email: string, otp: string, password?: string) =>
      send("/api/auth/verify-email", { email, otp, password }, secret),
    limitScope: async () => {
      const [t] = await adminDb
        .select({ id: tenants.id })
        .from(tenants)
        .where(eq(tenants.adminEmail, APP_ADMIN));
      return t.id;
    },
  },
  {
    side: "a dashboard customer",
    register: (email: string, password: string) => {
      created.push(email);
      return send("/tenants/register", {
        name: "Resend Corp",
        adminEmail: email,
        password,
      });
    },
    login: (email: string, password: string) =>
      send("/dashboard/login", { adminEmail: email, password }),
    verify: (email: string, otp: string, password?: string) =>
      send("/tenants/verify-email", { adminEmail: email, otp, password }),
    limitScope: async () => "tenant-admin",
  },
];

describe.each(sides)("unverified account of $side", (s) => {
  let n = 0;
  let email: string;
  beforeEach(async () => {
    email = `resend-${run}-${s.side.length}-${n++}@sentineltest.com`;
    // Someone signs up with an email that may not be theirs.
    expect((await s.register(email, STRANGER)).status).toBe(201);
  });

  it("signing in sends a new code, and the old one stops working", async () => {
    const res = await s.login(email, STRANGER);

    expect(res).toMatchObject({ status: 403, code: "EMAIL_NOT_VERIFIED" });
    expect(codes(email)).toHaveLength(2);
    const [first, second] = codes(email);
    if (first !== second) {
      expect((await s.verify(email, first, STRANGER)).status).toBe(401);
    }
    expect((await s.verify(email, second, STRANGER)).status).toBe(200);
    expect((await s.login(email, STRANGER)).status).toBe(200);
  });

  it("the email's owner signs in with their own password and keeps it", async () => {
    expect((await s.login(email, OWNER)).code).toBe("EMAIL_NOT_VERIFIED");
    expect((await s.verify(email, lastCode(email), OWNER)).status).toBe(200);

    expect((await s.login(email, OWNER)).status).toBe(200);
    expect((await s.login(email, STRANGER)).status).toBe(401);
  });

  it("the owner can sign up again instead", async () => {
    expect((await s.register(email, OWNER)).status).toBe(201);
    expect((await s.verify(email, lastCode(email), OWNER)).status).toBe(200);

    expect((await s.login(email, OWNER)).status).toBe(200);
    expect((await s.login(email, STRANGER)).status).toBe(401);
  });

  it("a stranger asking for the newest code still can't set the password", async () => {
    await s.login(email, OWNER);
    await s.login(email, STRANGER);
    // The owner types whichever code came last, with their own password.
    expect((await s.verify(email, lastCode(email), OWNER)).status).toBe(200);

    expect((await s.login(email, STRANGER)).status).toBe(401);
    expect((await s.login(email, OWNER)).status).toBe(200);
  });

  it("a code sent without a password never keeps a contested one", async () => {
    await s.login(email, OWNER);
    // As SDK 0.2 does.
    expect((await s.verify(email, lastCode(email))).status).toBe(200);

    expect((await s.login(email, STRANGER)).status).toBe(401);
    expect((await s.login(email, OWNER)).status).toBe(401);
  });

  it("a plain sign-up verified without a password works as before", async () => {
    expect((await s.verify(email, lastCode(email))).status).toBe(200);
    expect((await s.login(email, STRANGER)).status).toBe(200);
  });

  it("a wrong code changes nothing", async () => {
    await s.login(email, OWNER);
    const wrong = lastCode(email) === "000000" ? "111111" : "000000";
    expect((await s.verify(email, wrong, OWNER)).status).toBe(401);

    expect((await s.login(email, OWNER)).code).toBe("EMAIL_NOT_VERIFIED");
  });

  it("refuses a password that sign-up would refuse, and keeps the code", async () => {
    await s.login(email, OWNER);
    const code = lastCode(email);

    expect((await s.login(email, "short")).status).toBe(400);
    vi.mocked(isPasswordPwned).mockResolvedValueOnce(true);
    expect((await s.login(email, "Breached!Password1")).status).toBe(400);
    expect(codes(email)).toHaveLength(2);

    vi.mocked(isPasswordPwned).mockResolvedValueOnce(true);
    expect((await s.verify(email, code, "Breached!Password1")).status).toBe(
      400
    );
    expect((await s.verify(email, code, OWNER)).status).toBe(200);
  });

  it("a verified account is untouched by all of this", async () => {
    await s.verify(email, lastCode(email), STRANGER);
    mail.sendOtpEmail.mockClear();

    expect((await s.register(email, OWNER)).status).toBe(409);
    expect((await s.login(email, OWNER)).status).toBe(401);
    expect((await s.verify(email, "123456", OWNER)).status).toBe(400);
    expect(mail.sendOtpEmail).not.toHaveBeenCalled();
    expect((await s.login(email, STRANGER)).status).toBe(200);
  });

  it("sends one code a minute, and the last one keeps working", async () => {
    vi.stubEnv("RATE_LIMIT_DISABLED", "false");
    try {
      expect((await s.login(email, STRANGER)).message).toMatch(/new code/);
      const again = await s.login(email, OWNER);

      expect(again.code).toBe("EMAIL_NOT_VERIFIED");
      expect(again.message).toMatch(/in a minute/);
      expect(codes(email)).toHaveLength(2);
      expect((await s.verify(email, lastCode(email), OWNER)).status).toBe(200);
      expect((await s.login(email, OWNER)).status).toBe(200);
    } finally {
      vi.unstubAllEnvs();
      const scope = await s.limitScope();
      const keys = await redis.keys(`ratelimit:otp-gen-*:${scope}:${email}`);
      expect(keys.length).toBe(3);
      await redis.del(...keys);
    }
  });

  it("keeps the earlier code when a new one can't be emailed", async () => {
    const code = lastCode(email);
    mail.sendOtpEmail.mockRejectedValueOnce(new Error("mail is down"));
    expect((await s.login(email, OWNER)).status).toBe(500);

    expect((await s.verify(email, code, OWNER)).status).toBe(200);
  });
});

describe("company name", () => {
  it("is the one sent with the code, not a stranger's", async () => {
    const email = `resend-name-${run}@sentineltest.com`;
    created.push(email);
    const signUp = (name: string, password: string) =>
      send("/tenants/register", { name, adminEmail: email, password });
    await signUp("Stranger Ltd", STRANGER);
    await signUp("Owner Ltd", OWNER);
    await send("/tenants/verify-email", {
      adminEmail: email,
      otp: lastCode(email),
      password: OWNER,
      name: "Owner Ltd",
    });

    const [row] = await adminDb
      .select({ name: tenants.name, verified: tenants.isVerified })
      .from(tenants)
      .where(eq(tenants.adminEmail, email));
    expect(row).toEqual({ name: "Owner Ltd", verified: true });
  });
});

describe("stored state while unverified", () => {
  it("keeps one usable code, and no password once it is contested", async () => {
    const email = `resend-state-${run}@example.com`;
    await send("/api/auth/register", { email, password: STRANGER }, secret);
    await send("/api/auth/login", { email, password: OWNER }, secret);

    const [user] = await adminDb
      .select()
      .from(users)
      .where(eq(users.email, email));
    expect(user.isVerified).toBe(false);
    expect(user.passwordHash).toBeNull();
    const tokens = await adminDb
      .select({ usedAt: otpTokens.usedAt })
      .from(otpTokens)
      .where(
        and(
          eq(otpTokens.userId, user.id),
          eq(otpTokens.type, "email_verification")
        )
      );
    expect(tokens.filter((t) => t.usedAt === null)).toHaveLength(1);
  });
});
