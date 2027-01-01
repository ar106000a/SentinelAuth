/** Requests from customers' mobile apps, which have no Origin header. */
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
import { riskLogs, tenants, users } from "../db/schema/index.js";
import { updateTenantSettings } from "../services/tenant-settings.service.js";
import { updateSettingsSchema } from "../validators/settings.validator.js";
import { hashPassword } from "../utils/crypto.js";
import { sendOtpEmail } from "../services/email.service.js";
import { cleanupTenants, seedTenant } from "./utils/seed.js";
import { turnOnTwoFactor } from "./utils/two-factor.js";
import { generate } from "./utils/totp.js";

vi.mock("../services/email.service.js", () => ({
  sendOtpEmail: vi.fn().mockResolvedValue(undefined),
  sendSecurityNotice: vi.fn().mockResolvedValue(undefined),
}));

const APP_ID = "com.example.game";
const ORIGIN = "https://app.example.com";
const PASSWORD = "Correct-horse-battery-7";
const EMAILS = ["mobile-a@sentineltest.com", "mobile-b@sentineltest.com"];

interface Keys {
  id: string;
  publishable: string;
  secret: string;
}
let mine: Keys;
let other: Keys;

async function newTenant(adminEmail: string): Promise<Keys> {
  const { tenant, rawSecret, publishableKey } = await seedTenant({
    adminEmail,
  });
  return { id: tenant.id, publishable: publishableKey, secret: rawSecret };
}

beforeAll(async () => {
  await cleanupTenants(EMAILS);
  mine = await newTenant(EMAILS[0]);
  other = await newTenant(EMAILS[1]);
});
beforeEach(async () => {
  await updateTenantSettings(mine.id, {
    mobileApps: [APP_ID],
    allowedOrigins: [ORIGIN],
  });
});
afterAll(() => cleanupTenants(EMAILS));

interface Answer {
  status: number;
  data: Record<string, unknown> & {
    accessToken: string;
    refreshToken?: string;
    transport?: { mode: string; carrier: string };
  };
  code?: string;
  message?: string;
  headers: Headers;
}

async function call(
  method: string,
  path: string,
  headers: Record<string, string>,
  body?: object
): Promise<Answer> {
  const res = await app.fetch(
    new Request(`http://localhost${path}`, {
      method,
      headers: { "Content-Type": "application/json", ...headers },
      body: body && JSON.stringify(body),
    })
  );
  const json = (await res.json()) as {
    data: Answer["data"];
    error?: { code: string; message: string };
  };
  return {
    status: res.status,
    data: json.data,
    code: json.error?.code,
    message: json.error?.message,
    headers: res.headers,
  };
}

const fromApp = (
  tenant = mine,
  appId: string | null = APP_ID
): Record<string, string> => ({
  Authorization: `Bearer ${tenant.publishable}`,
  ...(appId !== null && { "X-SentinelAuth-App": appId }),
});

const providers = (headers: Record<string, string>) =>
  call("GET", "/api/auth/providers", headers);

describe("which requests without an Origin the publishable key works for", () => {
  it("a registered app", async () => {
    expect((await providers(fromApp())).status).toBe(200);
  });

  it("a registered app, whatever the case of its id", async () => {
    expect((await providers(fromApp(mine, "com.Example.Game"))).status).toBe(
      200
    );
  });

  it("not an app that isn't registered, and says where to add it", async () => {
    const res = await providers(fromApp(mine, "com.example.other"));
    expect(res.status).toBe(403);
    expect(res.code).toBe("APP_NOT_ALLOWED");
    expect(res.message).toContain("com.example.other");
    expect(res.message).toContain("Mobile apps");
  });

  it("doesn't repeat an id that can't be one", async () => {
    const res = await providers(fromApp(mine, "<b>hello</b>"));
    expect(res.code).toBe("APP_NOT_ALLOWED");
    expect(res.message).not.toContain("<b>");
  });

  it("not a request without an app id, as before", async () => {
    const res = await providers(fromApp(mine, null));
    expect(res.code).toBe("PUBLISHABLE_KEY_SERVER_USE");
  });

  it("not another customer's app", async () => {
    expect((await providers(fromApp(other))).code).toBe("APP_NOT_ALLOWED");
  });
});

describe("the app id changes nothing for other callers", () => {
  it("a page on an address that isn't allowed stays refused", async () => {
    const res = await providers({
      ...fromApp(),
      Origin: "https://evil.example",
    });
    expect(res.code).toBe("ORIGIN_NOT_ALLOWED");
  });

  it("a secret key works as a server's, with or without it", async () => {
    const res = await providers({
      Authorization: `Bearer ${mine.secret}`,
      "X-SentinelAuth-App": "com.example.other",
    });
    expect(res.status).toBe(200);
  });
});

describe("the mobileApps setting", () => {
  it("survives saving other settings", async () => {
    const saved = await updateTenantSettings(mine.id, { riskThreshold: 0.6 });
    expect(saved.mobileApps).toEqual([APP_ID]);
    expect(saved.allowedOrigins).toEqual([ORIGIN]);
  });

  it("is in the audit log, before and after", async () => {
    await updateTenantSettings(mine.id, { mobileApps: ["com.example.two"] });
    const rows = await adminDb
      .select({ features: riskLogs.features })
      .from(riskLogs)
      .where(
        and(
          eq(riskLogs.tenantId, mine.id),
          eq(riskLogs.eventType, "settings_updated")
        )
      );
    expect(rows.map((r) => r.features)).toContainEqual({
      mobileApps: { from: [APP_ID], to: ["com.example.two"] },
    });
  });

  it.each(["com.example.game", "com.my_studio.Game2", "io.a-b.c"])(
    "accepts %s",
    (id) => {
      expect(updateSettingsSchema.parse({ mobileApps: [` ${id} `] })).toEqual({
        mobileApps: [id],
      });
    }
  );

  it.each(["game", "com.example.*", "https://example.com", "com..game", ""])(
    "refuses %j",
    (id) => {
      expect(updateSettingsSchema.safeParse({ mobileApps: [id] }).success).toBe(
        false
      );
    }
  );

  it("keeps one of two ids that differ only in case", () => {
    expect(
      updateSettingsSchema.parse({ mobileApps: ["com.a.b", "com.A.b"] })
    ).toEqual({ mobileApps: ["com.a.b"] });
  });
});

// ── Signed in ───────────────────────────────────────────────────────────────

let counter = 0;
async function newUser(
  tenant = mine,
  password: string | null = PASSWORD
): Promise<{ id: string; email: string }> {
  const email = `player${++counter}@example.com`;
  const [user] = await adminDb
    .insert(users)
    .values({
      tenantId: tenant.id,
      email,
      passwordHash: password && (await hashPassword(password)),
      isVerified: true,
    })
    .returning({ id: users.id });
  return { id: user.id, email };
}

const signIn = (email: string, headers = fromApp()) =>
  call("POST", "/api/auth/login", headers, { email, password: PASSWORD });

describe("a customer with cookie sessions", () => {
  const HOST = "auth.mobile-test.example";
  beforeAll(async () => {
    await adminDb
      .update(tenants)
      .set({ customDomain: HOST, domainStatus: "active", plan: "pro" })
      .where(eq(tenants.id, mine.id));
    await updateTenantSettings(mine.id, { tokenTransport: "cookie" });
  });
  afterAll(async () => {
    await updateTenantSettings(mine.id, { tokenTransport: "body" });
    await adminDb
      .update(tenants)
      .set({ customDomain: null, domainStatus: "none" })
      .where(eq(tenants.id, mine.id));
  });

  it("still gives the app its refresh token in the answer, never a cookie", async () => {
    const { email } = await newUser();
    const onHost = { ...fromApp(), Host: HOST };

    const signedIn = await signIn(email, onHost);
    expect(signedIn.data.refreshToken).toBeTruthy();
    expect(signedIn.data.transport).toMatchObject({
      mode: "body",
      carrier: "body",
    });
    expect(signedIn.headers.get("set-cookie")).toBeNull();

    const renewed = await call("POST", "/api/auth/refresh", onHost, {
      refreshToken: signedIn.data.refreshToken,
    });
    expect(renewed.data.refreshToken).toBeTruthy();
    expect(renewed.headers.get("set-cookie")).toBeNull();
  });
});

describe("POST /api/auth/delete-account", () => {
  const deleteAccount = (token: string, body: object, tenant = mine) =>
    call(
      "POST",
      "/api/auth/delete-account",
      { ...fromApp(tenant), "X-User-Token": token },
      body
    );
  const exists = async (id: string) =>
    (await adminDb.select().from(users).where(eq(users.id, id))).length === 1;

  it("deletes the user with the right password, and ends the session", async () => {
    const user = await newUser();
    const { data } = await signIn(user.email);

    const res = await deleteAccount(data.accessToken, { password: PASSWORD });

    expect(res.status).toBe(200);
    expect(await exists(user.id)).toBe(false);
    const renewed = await call("POST", "/api/auth/refresh", fromApp(), {
      refreshToken: data.refreshToken,
    });
    expect(renewed.status).toBe(401);
  });

  it("asks for the password, and refuses a wrong one", async () => {
    const user = await newUser();
    const { data } = await signIn(user.email);

    expect((await deleteAccount(data.accessToken, {})).code).toBe(
      "PASSWORD_REQUIRED"
    );
    expect(
      (await deleteAccount(data.accessToken, { password: "wrong" })).status
    ).toBe(401);
    expect(await exists(user.id)).toBe(true);
  });

  it("asks for the authenticator code when two-factor is on", async () => {
    const user = await newUser();
    const { data } = await signIn(user.email);
    const { secret } = await turnOnTwoFactor(
      { ...fromApp(), "X-User-Token": data.accessToken },
      PASSWORD
    );

    const without = await deleteAccount(data.accessToken, {
      password: PASSWORD,
    });
    expect(without.status).toBe(400);
    expect(await exists(user.id)).toBe(true);

    const withCode = await deleteAccount(data.accessToken, {
      password: PASSWORD,
      code: await generate({ secret }),
    });
    expect(withCode.status).toBe(200);
    expect(await exists(user.id)).toBe(false);
  });

  it("takes an emailed code from an account without a password", async () => {
    const user = await newUser();
    const { data } = await signIn(user.email);
    await adminDb
      .update(users)
      .set({ passwordHash: null })
      .where(eq(users.id, user.id));
    const headers = { ...fromApp(), "X-User-Token": data.accessToken };
    await call("POST", "/api/auth/mfa/email-code", headers, {});
    const emailCode = vi.mocked(sendOtpEmail).mock.lastCall![1];

    expect((await deleteAccount(data.accessToken, {})).code).toBe(
      "EMAIL_CODE_REQUIRED"
    );
    expect((await deleteAccount(data.accessToken, { emailCode })).status).toBe(
      200
    );
    expect(await exists(user.id)).toBe(false);
  });

  it("refuses a token from another customer's app", async () => {
    await updateTenantSettings(other.id, { mobileApps: [APP_ID] });
    const user = await newUser(other);
    const { data } = await signIn(user.email, fromApp(other));

    const res = await deleteAccount(data.accessToken, { password: PASSWORD });

    expect(res.status).toBe(401);
    expect(await exists(user.id)).toBe(true);
  });

  it("is off for customers without a registered app", async () => {
    const user = await newUser();
    const { data } = await signIn(user.email);
    await updateTenantSettings(mine.id, { mobileApps: [] });

    const res = await call(
      "POST",
      "/api/auth/delete-account",
      {
        Authorization: `Bearer ${mine.publishable}`,
        Origin: ORIGIN,
        "X-User-Token": data.accessToken,
      },
      { password: PASSWORD }
    );

    expect(res.status).toBe(403);
    expect(res.code).toBe("ACCOUNT_DELETION_OFF");
    expect(await exists(user.id)).toBe(true);
  });

  it("needs someone signed in", async () => {
    const res = await call("POST", "/api/auth/delete-account", fromApp(), {
      password: PASSWORD,
    });
    expect(res.status).toBe(401);
  });
});
