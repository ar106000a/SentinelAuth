import {
  describe,
  it,
  expect,
  beforeAll,
  afterAll,
  afterEach,
  vi,
} from "vitest";
import argon2 from "argon2";
import app from "../index.js";
import { env } from "../config/env.js";
import { adminDb } from "../db/index.js";
import { riskLogs, tenants } from "../db/schema/index.js";
import { and, eq } from "drizzle-orm";
import { cleanupTenants } from "./utils/seed.js";
import type {
  TenantLoginResponse,
  DashboardMeResponse,
  ApiSuccessResponse,
} from "@sentinelauth/types";

const TENANT_EMAIL = "dashboard-auth-test@sentineltest.com";
const UNVERIFIED_EMAIL = "dashboard-auth-unverified@sentineltest.com";
const TENANT_PASSWORD = "SuperSecure!Password123";
let sessionCookie: string;

beforeAll(async () => {
  // Register tenant
  await app.fetch(
    new Request("http://localhost/tenants/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Dashboard Test Corp",
        adminEmail: TENANT_EMAIL,
        password: TENANT_PASSWORD,
      }),
    })
  );

  // Force verify tenant directly in DB
  await adminDb
    .update(tenants)
    .set({
      isVerified: true,
      settings: { riskThreshold: 0.7, failOpen: true },
    })
    .where(eq(tenants.adminEmail, TENANT_EMAIL));
});

afterAll(async () => {
  await cleanupTenants([TENANT_EMAIL, UNVERIFIED_EMAIL]);
});

describe("POST /dashboard/login", () => {
  it("logs in with valid credentials and sets cookie", async () => {
    const res = await app.fetch(
      new Request("http://localhost/dashboard/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          adminEmail: TENANT_EMAIL,
          password: TENANT_PASSWORD,
        }),
      })
    );

    const body = (await res.json()) as ApiSuccessResponse<TenantLoginResponse>;

    expect(res.status).toBe(200);
    expect(body.success).toBe(true);
    expect(body.data.tenantName).toBe("Dashboard Test Corp");

    // Cookie should be set
    const cookieHeader = res.headers.get("set-cookie");
    expect(cookieHeader).toBeTruthy();
    expect(cookieHeader).toContain("dashboard_session=");
    expect(cookieHeader).toContain("HttpOnly");
    expect(cookieHeader).toContain("SameSite=Strict");

    // Extract cookie for subsequent tests
    sessionCookie = cookieHeader!.split(";")[0];
  });

  it("rejects wrong password with 401", async () => {
    const res = await app.fetch(
      new Request("http://localhost/dashboard/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          adminEmail: TENANT_EMAIL,
          password: "WrongPassword!123",
        }),
      })
    );

    expect(res.status).toBe(401);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe("AUTHENTICATION_ERROR");
  });

  it("rejects unknown email with same 401 — no enumeration", async () => {
    const res = await app.fetch(
      new Request("http://localhost/dashboard/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          adminEmail: "ghost@sentineltest.com",
          password: TENANT_PASSWORD,
        }),
      })
    );

    expect(res.status).toBe(401);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe("AUTHENTICATION_ERROR");
  });

  it("rejects invalid email format with 400", async () => {
    const res = await app.fetch(
      new Request("http://localhost/dashboard/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          adminEmail: "not-an-email",
          password: TENANT_PASSWORD,
        }),
      })
    );

    expect(res.status).toBe(400);
  });
});

describe("GET /dashboard/me", () => {
  it("returns tenant info with valid session cookie", async () => {
    const res = await app.fetch(
      new Request("http://localhost/dashboard/me", {
        headers: { Cookie: sessionCookie },
      })
    );

    const body = (await res.json()) as ApiSuccessResponse<DashboardMeResponse>;
    console.log("Full response body:", JSON.stringify(body));
    expect(res.status).toBe(200);
    expect(body.data.tenantId).toBeTruthy();
    expect(body.data.tenantName).toBe("Dashboard Test Corp");
    expect(body.data.settings.riskThreshold).toBe(0.7);
    expect(body.data.settings.failOpen).toBe(true);
    expect(body.data.plan).toMatchObject({ id: "free", phase: "beta" });
  });

  it("rejects request with no cookie", async () => {
    const res = await app.fetch(new Request("http://localhost/dashboard/me"));

    expect(res.status).toBe(401);
  });

  it("rejects request with invalid cookie value", async () => {
    const res = await app.fetch(
      new Request("http://localhost/dashboard/me", {
        headers: { Cookie: "dashboard_session=invalidtoken" },
      })
    );

    expect(res.status).toBe(401);
  });
});

describe("PUT /dashboard/me", () => {
  const rename = (name: unknown, cookie = sessionCookie) =>
    app.fetch(
      new Request("http://localhost/dashboard/me", {
        method: "PUT",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ name }),
      })
    );

  it("renames the app, trims the name and records the change", async () => {
    const res = await rename("  Renamed Corp  ");
    expect(res.status).toBe(200);
    const { data } =
      (await res.json()) as ApiSuccessResponse<DashboardMeResponse>;
    expect(data.tenantName).toBe("Renamed Corp");

    const me = await app.fetch(
      new Request("http://localhost/dashboard/me", {
        headers: { Cookie: sessionCookie },
      })
    );
    const body = (await me.json()) as ApiSuccessResponse<DashboardMeResponse>;
    expect(body.data.tenantName).toBe("Renamed Corp");

    const logs = await adminDb
      .select({ features: riskLogs.features })
      .from(riskLogs)
      .where(
        and(
          eq(riskLogs.tenantId, data.tenantId),
          eq(riskLogs.eventType, "settings_updated")
        )
      );
    expect(logs.map((l) => l.features)).toEqual([
      { appName: { from: "Dashboard Test Corp", to: "Renamed Corp" } },
    ]);

    // Saving the same name again is not a change.
    expect((await rename("Renamed Corp")).status).toBe(200);
    const after = await adminDb
      .select({ id: riskLogs.id })
      .from(riskLogs)
      .where(
        and(
          eq(riskLogs.tenantId, data.tenantId),
          eq(riskLogs.eventType, "settings_updated")
        )
      );
    expect(after).toHaveLength(1);
  });

  it.each([
    ["too short", "A"],
    ["only spaces", "     "],
    ["too long", "x".repeat(101)],
    ["a line break", "Acme\nCorp"],
    ["not text", 42],
    ["missing", undefined],
  ])("rejects a name that is %s", async (_why, name) => {
    expect((await rename(name)).status).toBe(400);
  });

  it("needs a session", async () => {
    expect((await rename("Nope Corp", "")).status).toBe(401);
  });
});

describe("POST /dashboard/logout", () => {
  it("logs out and clears cookie", async () => {
    const res = await app.fetch(
      new Request("http://localhost/dashboard/logout", {
        method: "POST",
        headers: { Cookie: sessionCookie },
      })
    );

    expect(res.status).toBe(200);

    // Cookie should be cleared
    const cookieHeader = res.headers.get("set-cookie");
    expect(cookieHeader).toBeTruthy();
    expect(cookieHeader).toContain("dashboard_session=;");
  });

  it("session is invalid after logout", async () => {
    const res = await app.fetch(
      new Request("http://localhost/dashboard/me", {
        headers: { Cookie: sessionCookie },
      })
    );

    expect(res.status).toBe(401);
  });

  it("logs out even without a session cookie, so a browser can always clean up", async () => {
    const res = await app.fetch(
      new Request("http://localhost/dashboard/logout", {
        method: "POST",
      })
    );

    expect(res.status).toBe(200);
    expect(res.headers.get("set-cookie")).toContain("dashboard_session=;");
  });
});

function login(adminEmail: string, password: string) {
  return app.fetch(
    new Request("http://localhost/dashboard/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ adminEmail, password }),
    })
  );
}

describe("dashboard session cookie scope", () => {
  const original = env.COOKIE_DOMAIN;
  afterEach(() => {
    env.COOKIE_DOMAIN = original;
  });

  it("is host-only when COOKIE_DOMAIN is empty", async () => {
    env.COOKIE_DOMAIN = "";
    const res = await login(TENANT_EMAIL, TENANT_PASSWORD);

    expect(res.status).toBe(200);
    expect(res.headers.get("set-cookie")).toContain("dashboard_session=");
    expect(res.headers.get("set-cookie")).not.toMatch(/Domain=/i);
  });

  it("uses COOKIE_DOMAIN when set", async () => {
    env.COOKIE_DOMAIN = "example.com";
    const res = await login(TENANT_EMAIL, TENANT_PASSWORD);

    expect(res.headers.get("set-cookie")).toContain("Domain=example.com");
  });
});

describe("dashboard login does not reveal accounts", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("runs a password check for an unknown email too", async () => {
    const verify = vi.spyOn(argon2, "verify");
    const res = await login("nobody-here@sentineltest.com", TENANT_PASSWORD);

    expect(res.status).toBe(401);
    expect(verify).toHaveBeenCalledTimes(1);
  });

  it("asks an unverified account for its code, whatever the password", async () => {
    await app.fetch(
      new Request("http://localhost/tenants/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "Unverified Corp",
          adminEmail: UNVERIFIED_EMAIL,
          password: TENANT_PASSWORD,
        }),
      })
    );

    for (const password of ["Another!Password123", TENANT_PASSWORD]) {
      const res = await login(UNVERIFIED_EMAIL, password);
      expect(res.status).toBe(403);
      expect(await res.json()).toMatchObject({
        error: { code: "EMAIL_NOT_VERIFIED" },
      });
      expect(res.headers.get("set-cookie")).toBeNull();
    }
  });
});

describe("stale dashboard cookies", () => {
  const STALE = "dashboard_session=0123456789abcdef0123456789abcdef";
  const original = env.COOKIE_DOMAIN;
  afterEach(() => {
    env.COOKIE_DOMAIN = original;
  });

  async function freshCookie() {
    const res = await login(TENANT_EMAIL, TENANT_PASSWORD);
    return res.headers.get("set-cookie")!.split(";")[0];
  }

  function me(cookie: string) {
    return app.fetch(
      new Request("http://localhost/dashboard/me", {
        headers: { Cookie: cookie },
      })
    );
  }

  it("uses the valid session when a stale cookie is sent first", async () => {
    const fresh = await freshCookie();

    expect((await me(`${STALE}; ${fresh}`)).status).toBe(200);
  });

  it("rejects when every session cookie is invalid", async () => {
    expect(
      (await me(`${STALE}; ${STALE.replace("0123", "9876")}`)).status
    ).toBe(401);
  });

  it("deletes a parent-domain cookie at login when the cookie is host-only", async () => {
    env.COOKIE_DOMAIN = "";
    const res = await app.fetch(
      new Request("http://localhost/dashboard/login", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Host: "dashboard.example.com",
        },
        body: JSON.stringify({
          adminEmail: TENANT_EMAIL,
          password: TENANT_PASSWORD,
        }),
      })
    );
    const cookies = res.headers.getSetCookie();

    expect(res.status).toBe(200);
    expect(
      cookies.some(
        (c) => c.includes("Domain=example.com") && c.includes("Max-Age=0")
      )
    ).toBe(true);
    expect(
      cookies.some(
        (c) => /^dashboard_session=[^;]+/.test(c) && !/Domain=/i.test(c)
      )
    ).toBe(true);
  });

  it("revokes every presented session at logout and clears both cookies", async () => {
    env.COOKIE_DOMAIN = "";
    const fresh = await freshCookie();
    const res = await app.fetch(
      new Request("http://localhost/dashboard/logout", {
        method: "POST",
        headers: {
          Cookie: `${STALE}; ${fresh}`,
          Host: "dashboard.example.com",
        },
      })
    );
    const cookies = res.headers.getSetCookie();

    expect(res.status).toBe(200);
    expect(cookies.some((c) => c.includes("Domain=example.com"))).toBe(true);
    expect(cookies.some((c) => !/Domain=/i.test(c))).toBe(true);
    expect((await me(fresh)).status).toBe(401);
  });
});
