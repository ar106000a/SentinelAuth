/** Changing a password, seeing and ending sessions, and blocking a user. */
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { and, desc, eq } from "drizzle-orm";
import app from "../index.js";
import { adminDb } from "../db/index.js";
import { riskLogs, tenants, users } from "../db/schema/index.js";
import { backgroundWorkDone } from "../lib/background.js";
import { sendOtpEmail, sendSecurityNotice } from "../services/email.service.js";
import { isPasswordPwned } from "../services/hibp.service.js";
import { hashPassword } from "../utils/crypto.js";
import { cleanupTenants, seedTenant } from "./utils/seed.js";
import { generate } from "./utils/totp.js";
import { turnOnTwoFactor } from "./utils/two-factor.js";

vi.mock("../services/email.service.js", () => ({
  sendOtpEmail: vi.fn().mockResolvedValue(undefined),
  sendSecurityNotice: vi.fn().mockResolvedValue(undefined),
}));

const ADMIN = "account-controls@sentineltest.com";
const OTHER_ADMIN = "account-controls-other@sentineltest.com";
const ORIGIN = "https://app.example.com";
const PASSWORD = "Correct-horse-battery-7";
const NEW_PASSWORD = "Plover-quartz-lantern-9";
const CHROME =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36";
const IPHONE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 19_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.1 Mobile/15E148 Safari/604.1";

let tenantId: string;
let browser: Record<string, string>;
let otherBrowser: Record<string, string>;

beforeAll(async () => {
  await cleanupTenants([ADMIN, OTHER_ADMIN]);
  const passwordHash = await hashPassword(PASSWORD);
  const [mine, other] = await Promise.all(
    [ADMIN, OTHER_ADMIN].map((adminEmail) => seedTenant({ adminEmail }))
  );
  tenantId = mine.tenant.id;
  await adminDb
    .update(tenants)
    .set({ passwordHash })
    .where(eq(tenants.id, tenantId));
  await adminDb
    .update(tenants)
    .set({ passwordHash })
    .where(eq(tenants.id, other.tenant.id));
  const from = (key: string) => ({
    Authorization: `Bearer ${key}`,
    Origin: ORIGIN,
  });
  browser = from(mine.publishableKey);
  otherBrowser = from(other.publishableKey);
});
afterAll(() => cleanupTenants([ADMIN, OTHER_ADMIN]));
beforeEach(() => {
  vi.mocked(sendSecurityNotice).mockClear();
  vi.mocked(sendOtpEmail).mockClear();
});

interface Answer<T> {
  status: number;
  data: T;
  error?: { code: string; message: string };
  cookie: string | null;
}

async function call<T = unknown>(
  method: string,
  path: string,
  headers: Record<string, string>,
  body?: object
): Promise<Answer<T>> {
  const res = await app.fetch(
    new Request(`http://localhost${path}`, {
      method,
      headers: { "Content-Type": "application/json", ...headers },
      ...(body && { body: JSON.stringify(body) }),
    })
  );
  const json = (await res.json()) as Pick<Answer<T>, "data" | "error">;
  return {
    status: res.status,
    ...json,
    cookie: res.headers.get("set-cookie")?.split(";")[0] ?? null,
  };
}

let counter = 0;
async function newUser(password: string | null = PASSWORD) {
  const email = `controls${++counter}@example.com`;
  const [{ id }] = await adminDb
    .insert(users)
    .values({
      tenantId,
      email,
      passwordHash: password && (await hashPassword(password)),
      isVerified: true,
    })
    .returning({ id: users.id });
  return { id, email };
}

interface Tokens {
  accessToken: string;
  refreshToken: string;
}
const login = (email: string, password = PASSWORD, userAgent = CHROME) =>
  call<Tokens>(
    "POST",
    "/api/auth/login",
    { ...browser, "User-Agent": userAgent, "x-forwarded-for": "203.0.113.7" },
    { email, password }
  );

async function signIn(email: string, password = PASSWORD, userAgent = CHROME) {
  const res = await login(email, password, userAgent);
  expect(res.status, JSON.stringify(res.error)).toBe(200);
  return res.data;
}

const as = (tokens: Tokens) => ({
  ...browser,
  "X-User-Token": tokens.accessToken,
});
const refresh = ({ refreshToken }: Tokens) =>
  call<Tokens>("POST", "/api/auth/refresh", browser, { refreshToken });

async function events(userId: string | null): Promise<string[]> {
  const rows = await adminDb
    .select({ type: riskLogs.eventType })
    .from(riskLogs)
    .where(
      userId === null
        ? eq(riskLogs.tenantId, tenantId)
        : and(eq(riskLogs.tenantId, tenantId), eq(riskLogs.userId, userId))
    )
    .orderBy(desc(riskLogs.createdAt));
  return rows.map(({ type }) => type);
}

/** Signs the customer in to their own dashboard. */
async function dashboard(
  adminEmail = ADMIN,
  password = PASSWORD
): Promise<Record<string, string>> {
  const res = await call(
    "POST",
    "/dashboard/login",
    { "User-Agent": CHROME },
    {
      adminEmail,
      password,
    }
  );
  expect(res.status, JSON.stringify(res.error)).toBe(200);
  return { Cookie: res.cookie! };
}

interface SessionList {
  sessions: {
    id: string;
    current: boolean;
    device: string;
    ipAddress: string | null;
    createdAt: string;
    lastUsedAt: string;
  }[];
}

describe("emails to an app's users", () => {
  it("carry the app's name, and a customer's own emails don't", async () => {
    const appName = "Plover Notes";
    await adminDb
      .update(tenants)
      .set({ name: appName })
      .where(eq(tenants.id, tenantId));
    const { email } = await newUser();
    await call("POST", "/api/auth/forgot-password", browser, { email });
    await call("POST", "/tenants/forgot-password", {}, { adminEmail: ADMIN });
    await call("POST", "/api/auth/register", browser, {
      email: `controls${++counter}@example.com`,
      password: NEW_PASSWORD,
    });
    await backgroundWorkDone();

    const sent = vi
      .mocked(sendOtpEmail)
      .mock.calls.map(([to, , purpose, name]) => [to, purpose, name]);
    expect(sent).toHaveLength(3);
    expect(sent).toEqual(
      expect.arrayContaining([
        [email, "password_reset", appName],
        [ADMIN, "password_reset", null],
        [expect.any(String), "email_verification", appName],
      ])
    );
  });
});

describe("changing a password", () => {
  const change = (tokens: Tokens, body: object) =>
    call("POST", "/api/auth/change-password", as(tokens), body);

  it("keeps this device signed in and ends the others", async () => {
    const { id, email } = await newUser();
    const here = await signIn(email);
    const elsewhere = await signIn(email);

    const res = await change(here, {
      password: PASSWORD,
      newPassword: NEW_PASSWORD,
    });

    expect(res.status, JSON.stringify(res.error)).toBe(200);
    expect((await refresh(here)).status).toBe(200);
    expect((await refresh(elsewhere)).status).toBe(401);
    expect((await login(email, PASSWORD)).status).toBe(401);
    expect((await login(email, NEW_PASSWORD)).status).toBe(200);
    expect(await events(id)).toContain("password_changed");
    await backgroundWorkDone();
    expect(sendSecurityNotice).toHaveBeenCalledWith(
      email,
      expect.objectContaining({ kind: "password_changed" })
    );
  });

  it("needs the current password", async () => {
    const { email } = await newUser();
    const here = await signIn(email);

    const wrong = await change(here, {
      password: "not-my-password",
      newPassword: NEW_PASSWORD,
    });
    const missing = await change(here, { newPassword: NEW_PASSWORD });

    expect(wrong.status).toBe(401);
    expect(missing.error?.code).toBe("PASSWORD_REQUIRED");
    expect((await login(email, PASSWORD)).status).toBe(200);
  });

  it("needs the app's code as well when two-factor is on", async () => {
    const { email } = await newUser();
    const here = await signIn(email);
    const { secret } = await turnOnTwoFactor(as(here), PASSWORD);
    const body = { password: PASSWORD, newPassword: NEW_PASSWORD };

    expect((await change(here, body)).status).toBe(400);
    // The code of this moment was used to turn two-factor on.
    const code = await generate({ secret, epoch: Date.now() / 1000 + 30 });
    expect((await change(here, { ...body, code })).status).toBe(200);
  });

  it("refuses a short, leaked or unchanged password before using a code", async () => {
    const { email } = await newUser();
    const here = await signIn(email);
    const tryWith = (newPassword: string) =>
      change(here, { password: PASSWORD, newPassword });

    expect((await tryWith("short")).status).toBe(400);
    expect((await tryWith(PASSWORD)).status).toBe(400);
    vi.mocked(isPasswordPwned).mockResolvedValueOnce(true);
    expect((await tryWith(NEW_PASSWORD)).status).toBe(400);
    expect((await login(email, PASSWORD)).status).toBe(200);
  });

  it("lets someone who signs in with Google set a first one, by email", async () => {
    const { id, email } = await newUser();
    const here = await signIn(email);
    await adminDb
      .update(users)
      .set({ passwordHash: null })
      .where(eq(users.id, id));

    await call("POST", "/api/auth/mfa/email-code", as(here));
    const emailCode = vi.mocked(sendOtpEmail).mock.lastCall![1];
    const res = await change(here, { emailCode, newPassword: NEW_PASSWORD });

    expect(res.status, JSON.stringify(res.error)).toBe(200);
    expect((await login(email, NEW_PASSWORD)).status).toBe(200);
  });

  it("works the same for a customer's dashboard login", async () => {
    const here = await dashboard(OTHER_ADMIN);
    const elsewhere = await dashboard(OTHER_ADMIN);
    const body = { password: PASSWORD, newPassword: "Eleven-char" };

    const short = await call("POST", "/dashboard/change-password", here, body);
    const res = await call("POST", "/dashboard/change-password", here, {
      ...body,
      newPassword: NEW_PASSWORD,
    });

    // Customers need 12 characters, like at their sign-up.
    expect(short.status).toBe(400);
    expect(res.status, JSON.stringify(res.error)).toBe(200);
    expect((await call("GET", "/dashboard/me", here)).status).toBe(200);
    expect((await call("GET", "/dashboard/me", elsewhere)).status).toBe(401);
    await dashboard(OTHER_ADMIN, NEW_PASSWORD);
  });
});

describe("the sessions list", () => {
  const list = (tokens: Tokens) =>
    call<SessionList>("GET", "/api/auth/sessions", as(tokens));

  it("says which device each one is and marks this one", async () => {
    const { email } = await newUser();
    await signIn(email, PASSWORD, IPHONE);
    const here = await signIn(email);

    const { status, data } = await list(here);

    expect(status).toBe(200);
    expect(data.sessions).toHaveLength(2);
    expect(data.sessions[0]).toMatchObject({
      current: true,
      device: "Chrome on macOS",
      ipAddress: "203.0.113.7",
    });
    expect(data.sessions[1]).toMatchObject({
      current: false,
      device: "Safari on iPhone",
    });
  });

  it("moves the last use forward with each refresh", async () => {
    const { email } = await newUser();
    const here = await signIn(email);
    const before = (await list(here)).data.sessions[0].lastUsedAt;
    await new Promise((resolve) => setTimeout(resolve, 20));

    const { data } = await refresh(here);

    const after = (await list(data)).data.sessions[0].lastUsedAt;
    expect(Date.parse(after)).toBeGreaterThan(Date.parse(before));
  });

  it("leaves out sessions that ended", async () => {
    const { email } = await newUser();
    const elsewhere = await signIn(email);
    const here = await signIn(email);
    await call("POST", "/api/auth/logout", browser, {
      refreshToken: elsewhere.refreshToken,
    });

    expect((await list(here)).data.sessions).toHaveLength(1);
  });

  it("ends one session, and only one of your own", async () => {
    const { id, email } = await newUser();
    const stranger = await signIn((await newUser()).email);
    const elsewhere = await signIn(email);
    const here = await signIn(email);
    const end = (sessionId: string) =>
      call("POST", "/api/auth/sessions/end", as(here), { sessionId });
    const theirs = (await list(stranger)).data.sessions[0].id;
    const mine = (await list(here)).data.sessions.find((s) => !s.current)!.id;

    expect((await end(theirs)).status).toBe(404);
    expect((await end("not-an-id")).status).toBe(404);
    expect((await end(mine)).status).toBe(200);

    expect((await refresh(stranger)).status).toBe(200);
    expect((await refresh(elsewhere)).status).toBe(401);
    expect((await refresh(here)).status).toBe(200);
    expect(await events(id)).toContain("session_ended");
  });

  it("ends all the others at once", async () => {
    const { email } = await newUser();
    const elsewhere = [await signIn(email), await signIn(email)];
    const here = await signIn(email);

    const res = await call<{ ended: number }>(
      "POST",
      "/api/auth/sessions/end-others",
      as(here)
    );

    expect(res.data.ended).toBe(2);
    for (const other of elsewhere) {
      expect((await refresh(other)).status).toBe(401);
    }
    expect((await refresh(here)).status).toBe(200);
  });

  it("works the same for a customer's dashboard login", async () => {
    const elsewhere = await dashboard();
    const here = await dashboard();

    const { data } = await call<SessionList>(
      "GET",
      "/dashboard/sessions",
      here
    );
    const other = data.sessions.find((s) => !s.current)!;
    const res = await call("POST", "/dashboard/sessions/end", here, {
      sessionId: other.id,
    });

    expect(data.sessions.filter((s) => s.current)).toHaveLength(1);
    expect(other.device).toBe("Chrome on macOS");
    expect(res.status).toBe(200);
    expect((await call("GET", "/dashboard/me", elsewhere)).status).toBe(401);
    expect((await call("GET", "/dashboard/me", here)).status).toBe(200);
  });
});

describe("blocking a user", () => {
  const set = (
    what: "block" | "unblock",
    userId: string,
    headers: Record<string, string>
  ) => call("POST", `/dashboard/users/${userId}/${what}`, headers);

  it("ends their sessions and stops new ones until they are unblocked", async () => {
    const { id, email } = await newUser();
    const session = await signIn(email);
    const admin = await dashboard();

    expect((await set("block", id, admin)).status).toBe(200);

    expect((await refresh(session)).status).toBe(401);
    expect((await call("GET", "/api/auth/sessions", as(session))).status).toBe(
      401
    );
    const refused = await login(email);
    expect(refused.status).toBe(403);
    expect(refused.error?.code).toBe("ACCOUNT_BLOCKED");

    expect((await set("unblock", id, admin)).status).toBe(200);
    expect((await login(email)).status).toBe(200);
    expect(await events(id)).toEqual(
      expect.arrayContaining(["user_blocked", "user_unblocked"])
    );
  });

  it("tells only someone with the right password", async () => {
    const { id, email } = await newUser();
    await set("block", id, await dashboard());

    const res = await login(email, "not-my-password");

    expect(res.status).toBe(401);
    expect(res.error?.code).not.toBe("ACCOUNT_BLOCKED");
  });

  it("stops a sign-in that waits for its second step", async () => {
    const { id, email } = await newUser();
    const { secret } = await turnOnTwoFactor(as(await signIn(email)), PASSWORD);
    const waiting = await call<{ sessionChallenge: string }>(
      "POST",
      "/api/auth/login",
      browser,
      { email, password: PASSWORD }
    );
    await set("block", id, await dashboard());

    const code = await generate({ secret, epoch: Date.now() / 1000 + 30 });
    const res = await call("POST", "/api/auth/mfa/verify", browser, {
      sessionChallenge: waiting.data.sessionChallenge,
      code,
    });

    expect(waiting.data.sessionChallenge).toBeTruthy();
    expect(res.status).toBeGreaterThanOrEqual(400);
  });

  it("stays after a password reset", async () => {
    const { id, email } = await newUser();
    await set("block", id, await dashboard());
    await call("POST", "/api/auth/forgot-password", browser, { email });
    await backgroundWorkDone();
    const otp = vi.mocked(sendOtpEmail).mock.lastCall![1];
    await call("POST", "/api/auth/reset-password", browser, {
      email,
      otp,
      newPassword: NEW_PASSWORD,
    });

    const res = await login(email, NEW_PASSWORD);

    expect(res.error?.code).toBe("ACCOUNT_BLOCKED");
  });

  it("is only for the customer's own users, and shows in their list", async () => {
    const { id, email } = await newUser();
    const stranger = await dashboard(OTHER_ADMIN, NEW_PASSWORD);
    const admin = await dashboard();

    expect((await set("block", id, stranger)).status).toBe(404);
    expect((await set("block", "not-an-id", admin)).status).toBe(404);
    expect((await login(email)).status).toBe(200);

    await set("block", id, admin);
    const { data } = await call<{ entries: { blocked: boolean }[] }>(
      "GET",
      `/dashboard/users?search=${email}`,
      admin
    );
    expect(data.entries).toMatchObject([{ blocked: true }]);
  });

  it("can't reach another app's users with a user's token", async () => {
    const tokens = await signIn((await newUser()).email);
    const res = await call("GET", "/api/auth/sessions", {
      ...otherBrowser,
      "X-User-Token": tokens.accessToken,
    });
    expect(res.status).toBe(401);
  });
});
