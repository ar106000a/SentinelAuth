// Section 7.10: background domain re-verification and the edge ask endpoint.
import { randomUUID } from "crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import app from "../index.js";
import { adminDb, adminPool } from "../db/index.js";
import { tenants, type DomainStatus } from "../db/schema/index.js";
import { env } from "../config/env.js";
import { effectiveMode } from "../lib/transport.js";
import {
  type DomainVerifyDeps,
  verifyCustomDomain,
} from "../services/domain.service.js";
import {
  DOMAIN_RECHECK_INTERVAL_MS,
  nextRecheckState,
  runDomainRecheck,
} from "../services/domain-recheck.service.js";
import { cleanupTenants, seedTenant } from "./utils/seed.js";

const EDGE_TARGET = "edge.sentinelauth.com";
const EDGE_SECRET = "edge-secret-for-tests-0123456789abcdef";
const SIX_HOURS = DOMAIN_RECHECK_INTERVAL_MS;

const createdEmails: string[] = [];
let savedCnameTarget: string | undefined;
let savedEdgeSecret: string | undefined;
let savedDevSkip: boolean;

beforeAll(() => {
  savedCnameTarget = env.EDGE_CNAME_TARGET;
  savedEdgeSecret = env.EDGE_SHARED_SECRET;
  savedDevSkip = env.DEV_SKIP_DOMAIN_CHECKS;
  env.EDGE_CNAME_TARGET = EDGE_TARGET;
  env.DEV_SKIP_DOMAIN_CHECKS = false;
});

afterEach(() => {
  env.EDGE_SHARED_SECRET = savedEdgeSecret;
  env.DEV_SKIP_DOMAIN_CHECKS = false;
});

afterAll(async () => {
  env.EDGE_CNAME_TARGET = savedCnameTarget;
  env.EDGE_SHARED_SECRET = savedEdgeSecret;
  env.DEV_SKIP_DOMAIN_CHECKS = savedDevSkip;
  await cleanupTenants(createdEmails);
});

interface Fixture {
  id: string;
  rawSecret: string;
  domain: string;
  token: string;
}

async function seedDomainTenant(opts: {
  status: DomainStatus;
  failures?: number;
  choice?: "body" | "cookie";
  checkedAt?: Date | null;
}): Promise<Fixture> {
  const adminEmail = `recheck-${randomUUID()}@sentineltest.com`;
  createdEmails.push(adminEmail);
  const { tenant, rawSecret } = await seedTenant({ adminEmail });
  const domain = `auth.r${randomUUID().slice(0, 8)}.example.com`;
  const token = randomUUID().replace(/-/g, "");
  await adminDb
    .update(tenants)
    .set({
      customDomain: domain,
      domainStatus: opts.status,
      domainVerificationToken: token,
      domainCheckedAt: opts.checkedAt ?? null,
      domainCheckFailures: opts.failures ?? 0,
      settings: {
        riskThreshold: 0.7,
        failOpen: true,
        tokenTransport: opts.choice ?? "body",
        allowedOrigins: [],
      },
    })
    .where(eq(tenants.id, tenant.id));
  return { id: tenant.id, rawSecret, domain, token };
}

async function readTenant(id: string) {
  const [row] = await adminDb
    .select({
      customDomain: tenants.customDomain,
      domainStatus: tenants.domainStatus,
      domainCheckFailures: tenants.domainCheckFailures,
      domainCheckedAt: tenants.domainCheckedAt,
      transportVersion: tenants.transportVersion,
      settings: tenants.settings,
    })
    .from(tenants)
    .where(eq(tenants.id, id));
  return row;
}

/** DNS/HTTP deps where every check passes (ok=true) or the probe fails. */
function makeDeps(
  f: Fixture,
  ok: boolean,
  hook?: () => Promise<void>
): DomainVerifyDeps {
  return {
    resolveCname: async () => [`${EDGE_TARGET}.`],
    resolveTxt: async () => [[`sentinel-verify=${f.token}`]],
    lookup: async () => [{ address: "93.184.216.34", family: 4 }],
    fetchProbe: async () => {
      if (hook) await hook();
      if (!ok) throw new Error("connect ECONNREFUSED");
      return { status: 200, json: async () => ({ service: "sentinelauth" }) };
    },
  };
}

/** Read the transport object the API now emits for this tenant on its own host. */
async function transportFor(f: Fixture) {
  const res = await app.fetch(
    new Request("http://localhost/api/auth/transport-confirm", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${f.rawSecret}`,
        "Content-Type": "application/json",
        Host: f.domain,
      },
    })
  );
  expect(res.status).toBe(200);
  const body = (await res.json()) as {
    data: {
      transport: { mode: string; hostUrl: string | null; version: number };
    };
  };
  return body.data.transport;
}

function later(hours: number): Date {
  return new Date(Date.now() + (hours / 6) * SIX_HOURS);
}

describe("nextRecheckState (pure state machine)", () => {
  it.each([
    ["active", 0, true, "active", 0],
    ["active", 0, false, "active", 1],
    ["active", 1, false, "degraded", 2],
    ["active", 1, true, "active", 0],
    ["degraded", 2, false, "degraded", 3],
    ["degraded", 5, true, "active", 0],
    ["verified", 0, true, "active", 0],
    ["verified", 0, false, "verified", 1],
    ["pending", 0, true, "pending", 0],
    ["none", 0, false, "none", 0],
  ] as const)(
    "%s (failures %i) + success=%s -> %s (failures %i)",
    (status, failures, success, toStatus, toFailures) => {
      expect(nextRecheckState({ status, failures }, success)).toEqual({
        status: toStatus,
        failures: toFailures,
      });
    }
  );
});

describe("runDomainRecheck: failure counter against the database", () => {
  it("degrades an active cookie tenant after two consecutive failures, then restores it", async () => {
    const f = await seedDomainTenant({ status: "active", choice: "cookie" });
    const v0 = (await readTenant(f.id)).transportVersion;

    const before = await transportFor(f);
    expect(before.mode).toBe("cookie");
    expect(before.hostUrl).toBe(`https://${f.domain}`);

    // First failure: counted, still active, no version bump.
    const run1 = await runDomainRecheck({
      deps: makeDeps(f, false),
      tenantIds: [f.id],
    });
    expect(run1.reports).toMatchObject([
      { result: "failure_recorded", to: "active", failures: 1 },
    ]);
    let row = await readTenant(f.id);
    expect(row.domainStatus).toBe("active");
    expect(row.transportVersion).toBe(v0);

    // Second consecutive failure (next due run): degraded, version bumps.
    const run2 = await runDomainRecheck({
      deps: makeDeps(f, false),
      tenantIds: [f.id],
      now: later(6),
    });
    expect(run2.reports).toMatchObject([
      { result: "degraded", from: "active", to: "degraded", failures: 2 },
    ]);
    row = await readTenant(f.id);
    expect(row.domainStatus).toBe("degraded");
    expect(row.transportVersion).toBe(v0 + 1);
    expect(effectiveMode(row)).toBe("body");
    // The tenant's choice is untouched; only the capability changed.
    expect(row.settings.tokenTransport).toBe("cookie");

    const degraded = await transportFor(f);
    expect(degraded.mode).toBe("body");
    expect(degraded.hostUrl).toBeNull();
    expect(degraded.version).toBe(v0 + 1);

    // Success restores active and bumps again.
    const run3 = await runDomainRecheck({
      deps: makeDeps(f, true),
      tenantIds: [f.id],
      now: later(12),
    });
    expect(run3.reports).toMatchObject([
      { result: "restored", from: "degraded", to: "active", failures: 0 },
    ]);
    row = await readTenant(f.id);
    expect(row.domainStatus).toBe("active");
    expect(row.domainCheckFailures).toBe(0);
    expect(row.transportVersion).toBe(v0 + 2);

    const restored = await transportFor(f);
    expect(restored.mode).toBe("cookie");
    expect(restored.hostUrl).toBe(`https://${f.domain}`);
  });

  it("only counts consecutive failures: a success in between resets the streak", async () => {
    const f = await seedDomainTenant({ status: "active" });
    await runDomainRecheck({ deps: makeDeps(f, false), tenantIds: [f.id] });
    await runDomainRecheck({
      deps: makeDeps(f, true),
      tenantIds: [f.id],
      now: later(6),
    });
    expect((await readTenant(f.id)).domainCheckFailures).toBe(0);
    const run = await runDomainRecheck({
      deps: makeDeps(f, false),
      tenantIds: [f.id],
      now: later(12),
    });
    expect(run.reports).toMatchObject([
      { result: "failure_recorded", to: "active", failures: 1 },
    ]);
    expect((await readTenant(f.id)).domainStatus).toBe("active");
  });

  it("does not recheck a domain again before it is due", async () => {
    const f = await seedDomainTenant({ status: "active" });
    await runDomainRecheck({ deps: makeDeps(f, false), tenantIds: [f.id] });
    // An immediate second run (for example after a restart) must not count
    // as the second consecutive failure.
    const again = await runDomainRecheck({
      deps: makeDeps(f, false),
      tenantIds: [f.id],
    });
    expect(again.reports).toEqual([]);
    const row = await readTenant(f.id);
    expect(row.domainStatus).toBe("active");
    expect(row.domainCheckFailures).toBe(1);
  });

  it("promotes a verified domain to active when all checks pass", async () => {
    const f = await seedDomainTenant({ status: "verified" });
    const v0 = (await readTenant(f.id)).transportVersion;
    const run = await runDomainRecheck({
      deps: makeDeps(f, true),
      tenantIds: [f.id],
    });
    expect(run.reports).toMatchObject([
      { result: "promoted", from: "verified", to: "active" },
    ]);
    const row = await readTenant(f.id);
    expect(row.domainStatus).toBe("active");
    expect(row.transportVersion).toBe(v0 + 1);
  });

  it("ignores pending and none domains", async () => {
    const f = await seedDomainTenant({ status: "pending" });
    const run = await runDomainRecheck({
      deps: makeDeps(f, true),
      tenantIds: [f.id],
    });
    expect(run.reports).toEqual([]);
    expect((await readTenant(f.id)).domainStatus).toBe("pending");
  });
});

describe("runDomainRecheck: races and guards", () => {
  it("never downgrades when a manual verify succeeds while the job's checks are running", async () => {
    const f = await seedDomainTenant({ status: "active", failures: 1 });
    const v0 = (await readTenant(f.id)).transportVersion;

    const run = await runDomainRecheck({
      tenantIds: [f.id],
      // The job's probe fails, but before it reports, the tenant re-verifies
      // successfully from the dashboard.
      deps: makeDeps(f, false, async () => {
        await verifyCustomDomain(f.id, makeDeps(f, true));
      }),
    });

    expect(run.reports).toMatchObject([{ result: "stale" }]);
    const row = await readTenant(f.id);
    expect(row.domainStatus).toBe("active");
    expect(row.domainCheckFailures).toBe(0);
    expect(row.transportVersion).toBe(v0);
  });

  it("a failing manual verify that started before the job degraded the domain does not resurrect it", async () => {
    const f = await seedDomainTenant({ status: "active", failures: 1 });

    // The manual verify reads status=active, then (inside its probe) the job
    // records the second failure and degrades; the manual probe then fails.
    const result = await verifyCustomDomain(
      f.id,
      makeDeps(f, false, async () => {
        const run = await runDomainRecheck({
          deps: makeDeps(f, false),
          tenantIds: [f.id],
        });
        expect(run.reports).toMatchObject([{ result: "degraded" }]);
      })
    );

    // Before the fix the verify wrote back its pre-check snapshot ("active").
    // CNAME+TXT still pass, so the existing partial rule gives "verified";
    // what matters is that cookie capability is not restored.
    expect(result.status).not.toBe("active");
    const row = await readTenant(f.id);
    expect(row.domainStatus).toBe("verified");
    expect(effectiveMode(row)).toBe("body");
  });

  it("same race with every check failing: the domain stays degraded", async () => {
    const f = await seedDomainTenant({ status: "active", failures: 1 });
    const allFail: DomainVerifyDeps = {
      resolveCname: async () => {
        throw new Error("ENOTFOUND");
      },
      resolveTxt: async () => {
        throw new Error("ENOTFOUND");
      },
      lookup: async () => {
        await runDomainRecheck({ deps: makeDeps(f, false), tenantIds: [f.id] });
        throw new Error("ENOTFOUND");
      },
      fetchProbe: async () => {
        throw new Error("unreachable");
      },
    };
    const result = await verifyCustomDomain(f.id, allFail);
    expect(result.status).toBe("degraded");
    expect((await readTenant(f.id)).domainStatus).toBe("degraded");
  });

  it("a manual verify on an active domain whose checks fail never downgrades it or touches the streak", async () => {
    const f = await seedDomainTenant({ status: "active", failures: 1 });
    const result = await verifyCustomDomain(f.id, makeDeps(f, false));
    expect(result.status).toBe("active");
    expect((await readTenant(f.id)).domainCheckFailures).toBe(1);
  });

  it("a fully successful manual verify clears the failure streak", async () => {
    const f = await seedDomainTenant({ status: "active", failures: 1 });
    await verifyCustomDomain(f.id, makeDeps(f, true));
    expect((await readTenant(f.id)).domainCheckFailures).toBe(0);
  });

  it("writes nothing when the domain changes while the checks are running", async () => {
    const f = await seedDomainTenant({ status: "active", failures: 1 });
    const run = await runDomainRecheck({
      tenantIds: [f.id],
      deps: makeDeps(f, false, async () => {
        await adminDb
          .update(tenants)
          .set({ domainVerificationToken: randomUUID().replace(/-/g, "") })
          .where(eq(tenants.id, f.id));
      }),
    });
    expect(run.reports).toMatchObject([{ result: "domain_changed" }]);
    const row = await readTenant(f.id);
    expect(row.domainStatus).toBe("active");
    expect(row.domainCheckFailures).toBe(1);
    expect(row.domainCheckedAt).toBeNull();
  });

  it("does not overlap with itself in one process", async () => {
    const f = await seedDomainTenant({ status: "active" });
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const first = runDomainRecheck({
      deps: makeDeps(f, true, () => gate),
      tenantIds: [f.id],
    });
    // Give the first run time to take the lock and reach the probe.
    await new Promise((r) => setTimeout(r, 200));
    const second = await runDomainRecheck({
      deps: makeDeps(f, true),
      tenantIds: [f.id],
    });
    expect(second.skipped).toBe("already_running");
    release();
    expect((await first).reports).toHaveLength(1);
  });

  it("skips when another instance holds the advisory lock", async () => {
    const f = await seedDomainTenant({ status: "active" });
    const other = await adminPool.connect();
    try {
      await other.query("SELECT pg_advisory_lock(hashtext($1))", [
        "sentinelauth.domain_recheck",
      ]);
      const run = await runDomainRecheck({
        deps: makeDeps(f, false),
        tenantIds: [f.id],
      });
      expect(run.skipped).toBe("locked_elsewhere");
      expect((await readTenant(f.id)).domainCheckFailures).toBe(0);
    } finally {
      await other.query("SELECT pg_advisory_unlock(hashtext($1))", [
        "sentinelauth.domain_recheck",
      ]);
      other.release();
    }
    // Lock released: the next run proceeds.
    const run = await runDomainRecheck({
      deps: makeDeps(f, false),
      tenantIds: [f.id],
    });
    expect(run.reports).toHaveLength(1);
  });

  it("is skipped entirely when DEV_SKIP_DOMAIN_CHECKS is on", async () => {
    const f = await seedDomainTenant({ status: "active", failures: 1 });
    env.DEV_SKIP_DOMAIN_CHECKS = true;
    const run = await runDomainRecheck({
      deps: makeDeps(f, false),
      tenantIds: [f.id],
    });
    expect(run).toEqual({ skipped: "dev_skip", reports: [] });
    const row = await readTenant(f.id);
    expect(row.domainStatus).toBe("active");
    expect(row.domainCheckFailures).toBe(1);
  });
});

describe("GET /internal/domain-allowed", () => {
  function ask(domain: string | null, headers: Record<string, string> = {}) {
    const qs = domain === null ? "" : `?domain=${encodeURIComponent(domain)}`;
    return app.fetch(
      new Request(`http://localhost/internal/domain-allowed${qs}`, {
        headers,
      })
    );
  }
  const authed = () => ({ "X-Edge-Secret": EDGE_SECRET });

  it("fails closed with 503 when EDGE_SHARED_SECRET is not configured", async () => {
    const f = await seedDomainTenant({ status: "active" });
    env.EDGE_SHARED_SECRET = undefined;
    const res = await ask(f.domain, authed());
    expect(res.status).toBe(503);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe("EDGE_SECRET_NOT_CONFIGURED");
  });

  it("returns 401 when X-Edge-Secret is missing or wrong", async () => {
    const f = await seedDomainTenant({ status: "active" });
    env.EDGE_SHARED_SECRET = EDGE_SECRET;
    expect((await ask(f.domain)).status).toBe(401);
    expect(
      (await ask(f.domain, { "X-Edge-Secret": "x".repeat(EDGE_SECRET.length) }))
        .status
    ).toBe(401);
    expect((await ask(f.domain, { "X-Edge-Secret": "short" })).status).toBe(
      401
    );
  });

  it.each(["verified", "active", "degraded"] as const)(
    "returns 200 for a %s domain",
    async (status) => {
      const f = await seedDomainTenant({ status });
      env.EDGE_SHARED_SECRET = EDGE_SECRET;
      const res = await ask(f.domain, authed());
      expect(res.status).toBe(200);
      const body = (await res.json()) as {
        data: { allowed: boolean; domain: string };
      };
      expect(body.data).toEqual({ allowed: true, domain: f.domain });
    }
  );

  it.each(["pending", "none"] as const)(
    "returns 404 for a %s domain",
    async (status) => {
      const f = await seedDomainTenant({ status });
      env.EDGE_SHARED_SECRET = EDGE_SECRET;
      expect((await ask(f.domain, authed())).status).toBe(404);
    }
  );

  it("returns 404 for unknown or missing domains", async () => {
    env.EDGE_SHARED_SECRET = EDGE_SECRET;
    expect(
      (await ask("auth.nobody-owns-this.example.com", authed())).status
    ).toBe(404);
    expect((await ask(null, authed())).status).toBe(404);
    expect((await ask("", authed())).status).toBe(404);
  });

  it("normalizes case and a trailing dot", async () => {
    const f = await seedDomainTenant({ status: "active" });
    env.EDGE_SHARED_SECRET = EDGE_SECRET;
    expect((await ask(`${f.domain.toUpperCase()}.`, authed())).status).toBe(
      200
    );
  });

  it("is outside /api: no API key needed and no CORS headers", async () => {
    const f = await seedDomainTenant({ status: "active" });
    env.EDGE_SHARED_SECRET = EDGE_SECRET;
    const res = await ask(f.domain, {
      ...authed(),
      Origin: "https://evil.example.com",
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("access-control-allow-origin")).toBeNull();
    expect(res.headers.get("access-control-allow-credentials")).toBeNull();
  });
});
