// Nobody may find out who has an account by trying addresses. An address
// without an account gets the same answer as one with an account and the wrong
// password or code, for an app's users and for our own customers.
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
import { randomUUID } from "crypto";
import { eq, like } from "drizzle-orm";
import app from "../index.js";
import { adminDb } from "../db/index.js";
import { tenants, users } from "../db/schema/index.js";
import { sendOtpEmail } from "../services/email.service.js";
import { isPasswordPwned } from "../services/hibp.service.js";
import { hashPassword } from "../utils/crypto.js";
import { cleanupTenants, seedTenant } from "./utils/seed.js";

vi.mock("../services/email.service.js", () => ({
  sendOtpEmail: vi.fn().mockResolvedValue(undefined),
}));

const OWNER = "secrecy-app@sentineltest.com";
const CUSTOMERS = "secrecy-customer-";
const PASSWORD = "SecurePassword!123";
const NEW_PASSWORD = "AnotherSecure!456";
const BREACHED = "Breached!Password1";

let tenantId: string;
let secretKey: string;
let passwordHash: string;

const nobody = () => `${CUSTOMERS}nobody-${randomUUID()}@sentineltest.com`;

async function post(path: string, body: object, key?: string) {
  const res = await app.fetch(
    new Request(`http://localhost${path}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(key === undefined ? {} : { Authorization: `Bearer ${key}` }),
      },
      body: JSON.stringify(body),
    })
  );
  const { timestamp, ...answer } = (await res.json()) as {
    timestamp: string;
  };
  expect(timestamp).toBeTruthy();
  return { status: res.status, answer };
}

const appsUsers = {
  async create(isVerified: boolean) {
    const email = `secrecy-${randomUUID()}@example.com`;
    await adminDb
      .insert(users)
      .values({ tenantId, email, passwordHash, isVerified });
    return email;
  },
  login: (email: string, password: string) =>
    post("/api/auth/login", { email, password }, secretKey),
  verify: (email: string, otp: string, password?: string) =>
    post("/api/auth/verify-email", { email, otp, password }, secretKey),
  forgot: (email: string) =>
    post("/api/auth/forgot-password", { email }, secretKey),
  reset: (email: string, otp: string) =>
    post(
      "/api/auth/reset-password",
      { email, otp, newPassword: NEW_PASSWORD },
      secretKey
    ),
};

const ourCustomers: typeof appsUsers = {
  async create(isVerified) {
    const adminEmail = `${CUSTOMERS}${randomUUID()}@sentineltest.com`;
    const { tenant } = await seedTenant({ adminEmail, isVerified });
    await adminDb
      .update(tenants)
      .set({ passwordHash })
      .where(eq(tenants.id, tenant.id));
    return adminEmail;
  },
  login: (adminEmail, password) =>
    post("/dashboard/login", { adminEmail, password }),
  verify: (adminEmail, otp, password) =>
    post("/tenants/verify-email", { adminEmail, otp, password }),
  forgot: (adminEmail) => post("/tenants/forgot-password", { adminEmail }),
  reset: (adminEmail, otp) =>
    post("/tenants/reset-password", {
      adminEmail,
      otp,
      newPassword: NEW_PASSWORD,
    }),
};

const codesEmailedTo = (email: string): string[] =>
  vi
    .mocked(sendOtpEmail)
    .mock.calls.filter(([to]) => to === email)
    .map(([, code]) => code);

/** A code that was not emailed to anyone. */
const WRONG_CODE = "000000";

beforeAll(async () => {
  await cleanupTenants([OWNER]);
  passwordHash = await hashPassword(PASSWORD);
  const seeded = await seedTenant({ adminEmail: OWNER });
  tenantId = seeded.tenant.id;
  secretKey = seeded.rawSecret;
});

beforeEach(() => {
  vi.mocked(sendOtpEmail).mockResolvedValue(undefined);
});

afterEach(() => {
  vi.mocked(isPasswordPwned).mockResolvedValue(false);
});

afterAll(async () => {
  await cleanupTenants([OWNER]);
  await adminDb
    .delete(tenants)
    .where(like(tenants.adminEmail, `${CUSTOMERS}%`));
});

describe.each([
  ["an app's users", appsUsers],
  ["our customers", ourCustomers],
])("the answers to strangers about %s", (_who, people) => {
  it("are the same for a wrong password as for an unknown address", async () => {
    const wrong = await people.login(await people.create(true), "wrong-pass");
    expect(wrong.status).toBe(401);
    expect(await people.login(nobody(), "wrong-pass")).toEqual(wrong);
  });

  it("are the same for every sign-up code that doesn't work", async () => {
    const unknown = await people.verify(nobody(), WRONG_CODE);
    expect(unknown.status).toBe(401);

    const confirmed = await people.create(true);
    expect(await people.verify(confirmed, WRONG_CODE)).toEqual(unknown);
    const withoutCode = await people.create(false);
    expect(await people.verify(withoutCode, WRONG_CODE)).toEqual(unknown);
    const withCode = await people.create(false);
    await people.login(withCode, PASSWORD);
    expect(codesEmailedTo(withCode)).toHaveLength(1);
    // The fifth uses the code up; after it there is none.
    for (let i = 1; i <= 6; i++) {
      expect(await people.verify(withCode, WRONG_CODE), `try ${i}`).toEqual(
        unknown
      );
    }
  });

  it("say nothing about a new password before the sign-up code is right", async () => {
    vi.mocked(isPasswordPwned).mockResolvedValue(true);
    const email = await people.create(false);

    expect(await people.verify(email, WRONG_CODE, BREACHED)).toEqual(
      await people.verify(nobody(), WRONG_CODE, BREACHED)
    );
  });

  it("are the same for every reset code that doesn't work", async () => {
    const unknown = await people.reset(nobody(), WRONG_CODE);
    expect(unknown.status).toBe(401);

    const email = await people.create(true);
    expect(await people.reset(email, WRONG_CODE)).toEqual(unknown);
    await people.forgot(email);
    await vi.waitFor(() => expect(codesEmailedTo(email)).toHaveLength(1));
    for (let i = 1; i <= 6; i++) {
      expect(await people.reset(email, WRONG_CODE), `try ${i}`).toEqual(
        unknown
      );
    }
  });

  it("come before a reset code is emailed, so waiting for it can't be noticed", async () => {
    let emailed!: () => void;
    vi.mocked(sendOtpEmail).mockReturnValue(
      new Promise<void>((resolve) => (emailed = resolve))
    );
    const email = await people.create(true);
    const answer = await Promise.race([
      people.forgot(email),
      new Promise((resolve) => setTimeout(resolve, 1500, "still waiting")),
    ]);
    emailed();

    expect(answer).toEqual(await people.forgot(nobody()));
  });

  it("are the same when a reset code can't be emailed", async () => {
    vi.mocked(sendOtpEmail).mockRejectedValue(new Error("mail is down"));

    expect(await people.forgot(await people.create(true))).toEqual(
      await people.forgot(nobody())
    );
  });
});

describe("asking for a customer's reset code", () => {
  it("leaves the reset codes of that customer's own users alone", async () => {
    const email = await appsUsers.create(true);
    await appsUsers.forgot(email);
    await vi.waitFor(() => expect(codesEmailedTo(email)).toHaveLength(1));
    await ourCustomers.forgot(OWNER);
    await vi.waitFor(() => expect(codesEmailedTo(OWNER)).toHaveLength(1));

    const res = await appsUsers.reset(email, codesEmailedTo(email)[0]);
    expect(res.status).toBe(200);
  });
});
