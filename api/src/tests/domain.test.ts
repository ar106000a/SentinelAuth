import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import dnsCallback from "dns";
import dns from "dns/promises";
import https from "https";
import { EventEmitter } from "node:events";
import app from "../index.js";
import { adminDb } from "../db/index.js";
import { env } from "../config/env.js";
import { riskLogs, tenants } from "../db/schema/index.js";
import {
  defaultDomainVerifyDeps,
  executeSecureProbe,
  isDisallowedProbeAddress,
  verifyCustomDomain,
} from "../services/domain.service.js";
import { cleanupTenants } from "./utils/seed.js";

const TENANT_A_EMAIL = "domain-a@sentineltest.com";
const TENANT_B_EMAIL = "domain-b@sentineltest.com";
const PASSWORD = "SuperSecure!Password123";

let cookieA: string;
let cookieB: string;
let tenantAId: string;

async function createAndLoginTenant(email: string, name: string) {
  await app.fetch(
    new Request("http://localhost/tenants/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, adminEmail: email, password: PASSWORD }),
    })
  );

  await adminDb
    .update(tenants)
    .set({ isVerified: true })
    .where(eq(tenants.adminEmail, email));

  const [row] = await adminDb
    .select({ id: tenants.id })
    .from(tenants)
    .where(eq(tenants.adminEmail, email))
    .limit(1);

  const loginRes = await app.fetch(
    new Request("http://localhost/dashboard/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ adminEmail: email, password: PASSWORD }),
    })
  );
  const cookie = loginRes.headers.get("set-cookie")!.split(";")[0];
  return { id: row.id, cookie };
}

beforeAll(async () => {
  await cleanupTenants([TENANT_A_EMAIL, TENANT_B_EMAIL]);
  env.EDGE_CNAME_TARGET = "edge.sentinelauth.com";
  const a = await createAndLoginTenant(TENANT_A_EMAIL, "Domain Corp A");
  const b = await createAndLoginTenant(TENANT_B_EMAIL, "Domain Corp B");
  tenantAId = a.id;
  cookieA = a.cookie;
  cookieB = b.cookie;
});

afterAll(async () => {
  vi.restoreAllMocks();
  await cleanupTenants([TENANT_A_EMAIL, TENANT_B_EMAIL]);
});

describe("Phase 4 — Domain endpoints, settings, /health, and transport_changed audit", () => {
  it("blocks benchmark and private probe address ranges, including IPv6", () => {
    expect(isDisallowedProbeAddress("198.18.0.1")).toBe(true);
    expect(isDisallowedProbeAddress("198.19.255.255")).toBe(true);
    expect(isDisallowedProbeAddress("93.184.216.34")).toBe(false);
    expect(isDisallowedProbeAddress("127.0.0.1")).toBe(true);
    expect(isDisallowedProbeAddress("::")).toBe(true);
    expect(isDisallowedProbeAddress("::1")).toBe(true);
    expect(isDisallowedProbeAddress("fc00::1")).toBe(true);
    expect(isDisallowedProbeAddress("fe80::1")).toBe(true);
    expect(isDisallowedProbeAddress("::ffff:127.0.0.1")).toBe(true);
    expect(isDisallowedProbeAddress("::ffff:7f00:1")).toBe(true);
    expect(isDisallowedProbeAddress("2606:4700:4700::1111")).toBe(false);
  });

  it.each([
    ["192.0.0.170", "set aside for protocols"],
    ["224.0.0.1", "multicast"],
    ["255.255.255.255", "broadcast"],
    ["::7f00:1", "an old way to write 127.0.0.1"],
    ["64:ff9b::a9fe:a9fe", "169.254.169.254 behind NAT64"],
    ["2002:7f00:1::", "127.0.0.1 behind 6to4"],
    ["fec0::1", "site-local"],
    ["ff02::1", "multicast"],
  ])("blocks %s, which is no public address", (address) => {
    expect(isDisallowedProbeAddress(address)).toBe(true);
  });

  it.each([
    {
      name: "private DNS answer",
      answers: [{ address: "127.0.0.1", family: 4 }],
      url: "https://rebind.example.com/health",
    },
    {
      name: "mixed public and private DNS answers",
      answers: [
        { address: "93.184.216.34", family: 4 },
        { address: "169.254.169.254", family: 4 },
      ],
      url: "https://mixed.example.com/health",
    },
  ])("blocks at connect time with $name", async ({ answers, url }) => {
    const lookupSpy = vi.spyOn(dnsCallback, "lookup").mockImplementation(((
      _hostname: string,
      _options: unknown,
      callback: unknown
    ) => {
      (callback as (err: null, addresses: typeof answers) => void)(
        null,
        answers
      );
    }) as never);

    try {
      await expect(executeSecureProbe(url)).rejects.toMatchObject({
        code: "PROBE_BLOCKED_ADDRESS",
      });
      expect(lookupSpy).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({ all: true }),
        expect.any(Function)
      );
    } finally {
      lookupSpy.mockRestore();
    }
  });

  it("passes a total deadline and disables pooled sockets for the HTTPS probe", async () => {
    const request = Object.assign(new EventEmitter(), { end: vi.fn() });
    const abortSignal = new AbortController().signal;
    const timeoutSpy = vi
      .spyOn(AbortSignal, "timeout")
      .mockReturnValue(abortSignal);
    const requestSpy = vi.spyOn(https, "request").mockImplementation(((
      _url: URL,
      options: https.RequestOptions
    ) => {
      expect(options.signal).toBe(abortSignal);
      expect(options.agent).toBe(false);
      return request;
    }) as never);

    const probe = executeSecureProbe("https://example.com/health");
    request.emit("error", new Error("test request termination"));

    try {
      await expect(probe).rejects.toThrow("test request termination");
      expect(timeoutSpy).toHaveBeenCalledWith(5000);
      expect(requestSpy).toHaveBeenCalledOnce();
    } finally {
      timeoutSpy.mockRestore();
      requestSpy.mockRestore();
    }
  });

  it("GET /health includes service: 'sentinelauth'", async () => {
    const res = await app.fetch(new Request("http://localhost/health"));
    const body = (await res.json()) as { service: string; status: string };
    expect(body.service).toBe("sentinelauth");
  });

  it("POST /dashboard/domain rejects bad domains (apex, scheme, uppercase, <3 labels) with 400 DOMAIN_INVALID", async () => {
    for (const bad of [
      "acme.com",
      "https://auth.acme.com",
      "Auth.Acme.com",
      "auth.acme.com:3000",
      "auth.acme.com/path",
      "example.co.uk",
    ]) {
      const res = await app.fetch(
        new Request("http://localhost/dashboard/domain", {
          method: "POST",
          headers: { "Content-Type": "application/json", Cookie: cookieA },
          body: JSON.stringify({ domain: bad }),
        })
      );
      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({
        error: { code: "DOMAIN_INVALID" },
      });
    }
  });

  it("POST /dashboard/domain sets pending domain; a pending claim does not block others but a verified owner does", async () => {
    const resA = await app.fetch(
      new Request("http://localhost/dashboard/domain", {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookieA },
        body: JSON.stringify({ domain: "auth.acme-phase4.com" }),
      })
    );
    expect(resA.status).toBe(200);
    const bodyA = (await resA.json()) as {
      data: {
        domain: string;
        status: string;
        instructions: {
          cname: { host: string; value: string };
          txt: { host: string; value: string };
        };
      };
    };
    expect(bodyA.data.domain).toBe("auth.acme-phase4.com");
    expect(bodyA.data.status).toBe("pending");
    expect(bodyA.data.instructions.cname.value).toBe("edge.sentinelauth.com");
    expect(bodyA.data.instructions.txt.host).toBe(
      "_sentinel-verify.auth.acme-phase4.com"
    );
    expect(bodyA.data.instructions.txt.value).toMatch(
      /^sentinel-verify=[0-9a-f]{64}$/
    );

    const claimB = (domain: string) =>
      app.fetch(
        new Request("http://localhost/dashboard/domain", {
          method: "POST",
          headers: { "Content-Type": "application/json", Cookie: cookieB },
          body: JSON.stringify({ domain }),
        })
      );

    // Anti-squatting: A's unproven claim does not lock B out. B gets its own token.
    const resB = await claimB("auth.acme-phase4.com");
    expect(resB.status).toBe(200);
    const bodyB = (await resB.json()) as typeof bodyA;
    expect(bodyB.data.status).toBe("pending");
    expect(bodyB.data.instructions.txt.value).not.toBe(
      bodyA.data.instructions.txt.value
    );

    // Once A proves ownership, nobody else can claim it...
    await adminDb
      .update(tenants)
      .set({ domainStatus: "verified" })
      .where(eq(tenants.id, tenantAId));
    await claimB("auth.other-phase4.com");
    const resB2 = await claimB("auth.acme-phase4.com");
    expect(resB2.status).toBe(409);
    expect(await resB2.json()).toMatchObject({
      error: { code: "DOMAIN_IN_USE" },
    });

    // ...and the database refuses a second verified owner outright.
    const [b] = await adminDb
      .select({ id: tenants.id })
      .from(tenants)
      .where(eq(tenants.adminEmail, TENANT_B_EMAIL));
    await expect(
      adminDb
        .update(tenants)
        .set({ customDomain: "auth.acme-phase4.com", domainStatus: "verified" })
        .where(eq(tenants.id, b.id))
    ).rejects.toThrow();

    // Restore the state the following tests expect.
    await adminDb
      .update(tenants)
      .set({ domainStatus: "pending" })
      .where(eq(tenants.id, tenantAId));
    await adminDb
      .update(tenants)
      .set({
        customDomain: null,
        domainStatus: "none",
        domainVerificationToken: null,
      })
      .where(eq(tenants.id, b.id));
  });

  it("POST /dashboard/domain/verify handles CNAME mismatch, TXT mismatch, probe failure, and success to active", async () => {
    const getRes = await app.fetch(
      new Request("http://localhost/dashboard/domain", {
        headers: { Cookie: cookieA },
      })
    );
    const getJson = (await getRes.json()) as {
      data: { instructions: { txt: { value: string } } };
    };
    const expectedTxt = getJson.data.instructions.txt.value;

    // 1. CNAME mismatch
    vi.spyOn(dns, "resolveCname").mockResolvedValue(["wrong.target.com."]);
    vi.spyOn(dns, "resolveTxt").mockResolvedValue([[expectedTxt]]);
    vi.spyOn(dns, "lookup").mockResolvedValue([
      { address: "93.184.216.34", family: 4 },
    ] as never);
    const probeSpy = vi
      .spyOn(defaultDomainVerifyDeps, "fetchProbe")
      .mockRejectedValue(new Error("Unreachable in mock"));
    const cnameFail = await app.fetch(
      new Request("http://localhost/dashboard/domain/verify", {
        method: "POST",
        headers: { Cookie: cookieA },
      })
    );
    expect(cnameFail.status).toBe(200);
    const cnameFailBody = (await cnameFail.json()) as {
      data: { status: string; checks: Array<{ name: string; ok: boolean }> };
    };
    expect(cnameFailBody.data.status).toBe("pending");
    expect(cnameFailBody.data.checks.find((c) => c.name === "cname")?.ok).toBe(
      false
    );

    // 2. TXT mismatch
    vi.spyOn(dns, "resolveCname").mockResolvedValue(["edge.sentinelauth.com."]);
    vi.spyOn(dns, "resolveTxt").mockResolvedValue([["sentinel-verify=wrong"]]);
    const txtFail = await app.fetch(
      new Request("http://localhost/dashboard/domain/verify", {
        method: "POST",
        headers: { Cookie: cookieA },
      })
    );
    const txtFailBody = (await txtFail.json()) as {
      data: { status: string; checks: Array<{ name: string; ok: boolean }> };
    };
    expect(txtFailBody.data.status).toBe("pending");
    expect(txtFailBody.data.checks.find((c) => c.name === "txt")?.ok).toBe(
      false
    );

    // 3. CNAME + TXT pass, probe fails -> verified
    vi.spyOn(dns, "resolveTxt").mockResolvedValue([[expectedTxt]]);
    probeSpy.mockResolvedValueOnce({
      status: 200,
      json: async () => ({ status: "ok" }),
    });
    const probeFail = await app.fetch(
      new Request("http://localhost/dashboard/domain/verify", {
        method: "POST",
        headers: { Cookie: cookieA },
      })
    );
    const probeFailBody = (await probeFail.json()) as {
      data: { status: string; checks: Array<{ name: string; ok: boolean }> };
    };
    expect(probeFailBody.data.status).toBe("verified");
    expect(probeFailBody.data.checks.find((c) => c.name === "probe")?.ok).toBe(
      false
    );

    // 4. All three pass -> active
    probeSpy.mockResolvedValueOnce({
      status: 200,
      json: async () => ({ service: "sentinelauth", status: "ok" }),
    });
    const activeRes = await app.fetch(
      new Request("http://localhost/dashboard/domain/verify", {
        method: "POST",
        headers: { Cookie: cookieA },
      })
    );
    const activeBody = (await activeRes.json()) as {
      data: { status: string; checks: Array<{ name: string; ok: boolean }> };
    };
    expect(activeBody.data.status).toBe("active");
    expect(activeBody.data.checks.every((c) => c.ok)).toBe(true);

    // 5. Never downgrades an already-active domain
    probeSpy.mockRejectedValueOnce(new Error("TLS timeout"));
    const reverifyRes = await app.fetch(
      new Request("http://localhost/dashboard/domain/verify", {
        method: "POST",
        headers: { Cookie: cookieA },
      })
    );
    const reverifyBody = (await reverifyRes.json()) as {
      data: { status: string };
    };
    expect(reverifyBody.data.status).toBe("active");
  });

  it("PUT /dashboard/settings writes transport_changed audit log, GET /dashboard/settings returns effectiveMode & originWarnings, DELETE blocked in cookie mode", async () => {
    const putRes = await app.fetch(
      new Request("http://localhost/dashboard/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json", Cookie: cookieA },
        body: JSON.stringify({
          tokenTransport: "cookie",
          allowedOrigins: [
            "https://app.acme-phase4.com",
            "https://other-origin.example.com",
          ],
        }),
      })
    );
    expect(putRes.status).toBe(200);

    // Check GET /dashboard/settings
    const getSettings = await app.fetch(
      new Request("http://localhost/dashboard/settings", {
        headers: { Cookie: cookieA },
      })
    );
    expect(getSettings.status).toBe(200);
    const settingsBody = (await getSettings.json()) as {
      data: {
        effectiveMode: string;
        originWarnings: Array<{ origin: string; sameSite: boolean }>;
      };
    };
    expect(settingsBody.data.effectiveMode).toBe("cookie");
    expect(settingsBody.data.originWarnings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          origin: "https://app.acme-phase4.com",
          sameSite: true,
        }),
        expect.objectContaining({
          origin: "https://other-origin.example.com",
          sameSite: false,
        }),
      ])
    );

    // Check audit log event
    const logsRes = await app.fetch(
      new Request(
        "http://localhost/dashboard/audit-logs?eventType=transport_changed",
        { headers: { Cookie: cookieA } }
      )
    );
    expect(logsRes.status).toBe(200);
    const logsBody = (await logsRes.json()) as {
      data: {
        entries: Array<{
          eventType: string;
          features: { from: string; to: string };
        }>;
      };
    };
    expect(logsBody.data.entries.length).toBeGreaterThanOrEqual(1);
    expect(logsBody.data.entries[0].features).toEqual({
      from: "body",
      to: "cookie",
    });

    // Verify DB row directly too
    const dbLogs = await adminDb
      .select()
      .from(riskLogs)
      .where(eq(riskLogs.tenantId, tenantAId));
    expect(dbLogs.some((l) => l.eventType === "transport_changed")).toBe(true);

    // DELETE /dashboard/domain blocked in cookie mode
    const delBlocked = await app.fetch(
      new Request("http://localhost/dashboard/domain", {
        method: "DELETE",
        headers: { Cookie: cookieA },
      })
    );
    expect(delBlocked.status).toBe(409);
    expect(await delBlocked.json()).toMatchObject({
      error: { code: "DOMAIN_IN_USE" },
    });

    // Switch back to body, then DELETE succeeds
    await app.fetch(
      new Request("http://localhost/dashboard/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json", Cookie: cookieA },
        body: JSON.stringify({ tokenTransport: "body" }),
      })
    );

    const delOk = await app.fetch(
      new Request("http://localhost/dashboard/domain", {
        method: "DELETE",
        headers: { Cookie: cookieA },
      })
    );
    expect(delOk.status).toBe(200);
    expect(await delOk.json()).toMatchObject({ data: { deleted: true } });
  });

  it("handles null JSON body, same-domain idempotent re-POST, cookie-mode change 409, SSRF block, and verify race", async () => {
    // 1. JSON null body -> 400 DOMAIN_INVALID (not 500)
    const nullRes = await app.fetch(
      new Request("http://localhost/dashboard/domain", {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookieA },
        body: "null",
      })
    );
    expect(nullRes.status).toBe(400);
    expect(await nullRes.json()).toMatchObject({
      error: { code: "DOMAIN_INVALID" },
    });

    // Set and activate a domain
    const setRes = await app.fetch(
      new Request("http://localhost/dashboard/domain", {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookieA },
        body: JSON.stringify({ domain: "auth.race-test.com" }),
      })
    );
    const setJson = (await setRes.json()) as {
      data: { instructions: { txt: { value: string } }; version: number };
    };
    const txtVal = setJson.data.instructions.txt.value;

    // SSRF: resolving to 169.254.169.254 fails probe
    const ssrfVerify = await verifyCustomDomain(tenantAId, {
      resolveCname: async () => ["edge.sentinelauth.com."],
      resolveTxt: async () => [[txtVal]],
      lookup: async () => [{ address: "169.254.169.254", family: 4 }],
      fetchProbe: async () => {
        throw new Error("Should not fetch blocked IP");
      },
    });
    expect(ssrfVerify.status).toBe("verified");
    expect(ssrfVerify.checks.find((c) => c.name === "probe")?.ok).toBe(false);

    // Public IP succeeds to active
    const okVerify = await verifyCustomDomain(tenantAId, {
      resolveCname: async () => ["edge.sentinelauth.com."],
      resolveTxt: async () => [[txtVal]],
      lookup: async () => [{ address: "93.184.216.34", family: 4 }],
      fetchProbe: async () => ({
        status: 200,
        json: async () => ({ service: "sentinelauth" }),
      }),
    });
    expect(okVerify.status).toBe("active");
    const activeVersion = okVerify.version;

    // 2. Re-POSTing the same hostname returns current active state without resetting or bumping version
    const repostRes = await app.fetch(
      new Request("http://localhost/dashboard/domain", {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookieA },
        body: JSON.stringify({ domain: "auth.race-test.com" }),
      })
    );
    expect(repostRes.status).toBe(200);
    const repostJson = (await repostRes.json()) as {
      data: { status: string; version: number };
    };
    expect(repostJson.data.status).toBe("active");
    expect(repostJson.data.version).toBe(activeVersion);

    // 3. Changing domain while choice is cookie returns 409 DOMAIN_IN_USE
    await app.fetch(
      new Request("http://localhost/dashboard/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json", Cookie: cookieA },
        body: JSON.stringify({ tokenTransport: "cookie" }),
      })
    );
    const changeBlocked = await app.fetch(
      new Request("http://localhost/dashboard/domain", {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookieA },
        body: JSON.stringify({ domain: "auth.other-domain.com" }),
      })
    );
    expect(changeBlocked.status).toBe(409);
    expect(await changeBlocked.json()).toMatchObject({
      error: { code: "DOMAIN_IN_USE" },
    });

    // Switch back to body for race test
    await app.fetch(
      new Request("http://localhost/dashboard/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json", Cookie: cookieA },
        body: JSON.stringify({ tokenTransport: "body" }),
      })
    );

    // 4. Verify race: domain deleted mid-check throws 409 DOMAIN_CHANGED and does not set active on null domain
    await expect(
      verifyCustomDomain(tenantAId, {
        resolveCname: async () => ["edge.sentinelauth.com."],
        resolveTxt: async () => [[txtVal]],
        lookup: async () => [{ address: "93.184.216.34", family: 4 }],
        fetchProbe: async () => {
          await adminDb
            .update(tenants)
            .set({
              customDomain: null,
              domainStatus: "none",
              domainVerificationToken: null,
            })
            .where(eq(tenants.id, tenantAId));
          return {
            status: 200,
            json: async () => ({ service: "sentinelauth" }),
          };
        },
      })
    ).rejects.toMatchObject({ statusCode: 409, code: "DOMAIN_CHANGED" });

    const [afterRace] = await adminDb
      .select({
        customDomain: tenants.customDomain,
        domainStatus: tenants.domainStatus,
      })
      .from(tenants)
      .where(eq(tenants.id, tenantAId))
      .limit(1);
    expect(afterRace.customDomain).toBeNull();
    expect(afterRace.domainStatus).toBe("none");
  });
});
