/**
 * domain-recheck.service.ts
 *
 * Section 7.10: background re-verification of custom domains.
 *
 * Every DOMAIN_RECHECK_INTERVAL_MS the job re-runs the Section 7.8 checks
 * (CNAME, TXT, HTTPS health probe through the hardened `executeSecureProbe`)
 * for every tenant whose domain is `verified`, `active` or `degraded`:
 *
 *   - active:   success resets the failure streak. DEGRADE_AFTER_FAILURES
 *               consecutive failures set `degraded`. effectiveMode then falls
 *               back to body, hostUrl becomes null, transport_version bumps.
 *   - degraded: success restores `active` (version bumps); failure keeps
 *               counting.
 *   - verified: success (all three checks) promotes to `active`, the same
 *               outcome the dashboard verify endpoint would give; failure
 *               only counts. No downgrade target is defined for verified.
 *
 * "Success" means all three checks pass.
 *
 * Concurrency:
 *   - Runs never overlap: an in-process flag plus a Postgres session advisory
 *     lock (pg_try_advisory_lock), so a second API instance skips instead of
 *     double-counting.
 *   - Each state change happens in a transaction that locks the tenant row
 *     FOR UPDATE and applies the same domain-changed guard as
 *     verifyCustomDomain (custom_domain and verification token unchanged).
 *   - Stale results are discarded: if domain_checked_at changed between the
 *     job's read and its lock, another check (for example a manual verify that
 *     succeeded) already wrote a newer result. A late failure from the job must
 *     never downgrade a domain that was just verified.
 *   - Domains are only due when domain_checked_at is older than the interval
 *     (minus a small slack), so restarts and multiple instances cannot turn
 *     two quick runs into "two consecutive failures".
 *
 * Skipped entirely when DEV_SKIP_DOMAIN_CHECKS is on.
 */
import { and, eq, inArray, isNotNull, isNull, lt, or, sql } from "drizzle-orm";
import { adminDb, adminPool } from "../db";
import { tenants, type DomainStatus } from "../db/schema";
import { env } from "../config/env";
import { shouldBumpTransportVersion } from "../lib/transport";
import {
  defaultDomainVerifyDeps,
  runDomainChecks,
  type DomainVerifyDeps,
} from "./domain.service";

export const DOMAIN_RECHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;
/** A domain is due when its last check is older than interval minus this slack. */
const DUE_SLACK_MS = 5 * 60 * 1000;
export const DEGRADE_AFTER_FAILURES = 2;
export const RECHECK_STATUSES: readonly DomainStatus[] = [
  "verified",
  "active",
  "degraded",
];
const ADVISORY_LOCK_NAME = "sentinelauth.domain_recheck";

export interface RecheckState {
  status: DomainStatus;
  failures: number;
}

/**
 * Pure state machine for one re-verification result.
 * Statuses outside RECHECK_STATUSES are returned unchanged.
 */
export function nextRecheckState(
  current: RecheckState,
  success: boolean
): RecheckState {
  if (!RECHECK_STATUSES.includes(current.status)) return current;

  if (success) {
    return { status: "active", failures: 0 };
  }

  const failures = current.failures + 1;
  if (current.status === "active" && failures >= DEGRADE_AFTER_FAILURES) {
    return { status: "degraded", failures };
  }
  return { status: current.status, failures };
}

export type RecheckResult =
  | "unchanged"
  | "failure_recorded"
  | "degraded"
  | "restored"
  | "promoted"
  | "domain_changed"
  | "stale"
  | "not_eligible"
  | "error";

export interface TenantRecheckReport {
  tenantId: string;
  domain: string;
  result: RecheckResult;
  from?: DomainStatus;
  to?: DomainStatus;
  failures?: number;
  versionBumped?: boolean;
}

export interface RecheckRunSummary {
  skipped?: "dev_skip" | "already_running" | "locked_elsewhere";
  reports: TenantRecheckReport[];
}

interface RecheckCandidate {
  id: string;
  customDomain: string;
  domainVerificationToken: string;
  domainCheckedAt: Date | null;
}

export async function recheckTenantDomain(
  candidate: RecheckCandidate,
  deps: DomainVerifyDeps = defaultDomainVerifyDeps,
  now: Date = new Date()
): Promise<TenantRecheckReport> {
  const domain = candidate.customDomain;
  const outcome = await runDomainChecks(
    domain,
    candidate.domainVerificationToken,
    deps
  );
  const success = outcome.cnameOk && outcome.txtOk && outcome.probeOk;

  return adminDb.transaction(async (tx) => {
    const [locked] = await tx
      .select({
        customDomain: tenants.customDomain,
        domainStatus: tenants.domainStatus,
        domainVerificationToken: tenants.domainVerificationToken,
        domainVerifiedAt: tenants.domainVerifiedAt,
        domainCheckedAt: tenants.domainCheckedAt,
        domainCheckFailures: tenants.domainCheckFailures,
        settings: tenants.settings,
      })
      .from(tenants)
      .where(eq(tenants.id, candidate.id))
      .limit(1)
      .for("update");

    const base = { tenantId: candidate.id, domain };

    // Same guard as verifyCustomDomain: the domain must not have changed
    // while the checks were running.
    if (
      !locked ||
      locked.customDomain !== domain ||
      locked.domainVerificationToken !== candidate.domainVerificationToken
    ) {
      return { ...base, result: "domain_changed" };
    }

    // Someone else (manual verify, another run) recorded a newer check.
    if (
      (locked.domainCheckedAt?.getTime() ?? null) !==
      (candidate.domainCheckedAt?.getTime() ?? null)
    ) {
      return { ...base, result: "stale", from: locked.domainStatus };
    }

    if (!RECHECK_STATUSES.includes(locked.domainStatus)) {
      return { ...base, result: "not_eligible", from: locked.domainStatus };
    }

    const next = nextRecheckState(
      { status: locked.domainStatus, failures: locked.domainCheckFailures },
      success
    );

    const bump = shouldBumpTransportVersion(
      {
        tokenTransport: locked.settings?.tokenTransport,
        customDomain: locked.customDomain,
        domainStatus: locked.domainStatus,
      },
      {
        tokenTransport: locked.settings?.tokenTransport,
        customDomain: locked.customDomain,
        domainStatus: next.status,
      }
    );

    await tx
      .update(tenants)
      .set({
        domainStatus: next.status,
        domainCheckFailures: next.failures,
        domainCheckedAt: now,
        domainVerifiedAt:
          next.status === "active"
            ? (locked.domainVerifiedAt ?? now)
            : locked.domainVerifiedAt,
        ...(bump
          ? { transportVersion: sql`${tenants.transportVersion} + 1` }
          : {}),
        updatedAt: now,
      })
      .where(eq(tenants.id, candidate.id));

    let result: RecheckResult;
    if (next.status === locked.domainStatus) {
      result = success ? "unchanged" : "failure_recorded";
    } else if (next.status === "degraded") {
      result = "degraded";
    } else if (locked.domainStatus === "degraded") {
      result = "restored";
    } else {
      result = "promoted";
    }

    if (result === "degraded") {
      console.warn(
        `[domain-recheck] ${domain} degraded after ${next.failures} consecutive failed checks; tenant falls back to body transport`
      );
    }

    return {
      ...base,
      result,
      from: locked.domainStatus,
      to: next.status,
      failures: next.failures,
      versionBumped: bump,
    };
  });
}

let running = false;

/**
 * Runs one re-verification pass. Never overlaps with itself, in this process
 * or across instances sharing the database.
 *
 * `tenantIds` restricts the pass to specific tenants (tests); `now` lets tests
 * simulate the passage of time for the due check.
 */
export async function runDomainRecheck(
  options: {
    deps?: DomainVerifyDeps;
    now?: Date;
    tenantIds?: string[];
  } = {}
): Promise<RecheckRunSummary> {
  if (env.DEV_SKIP_DOMAIN_CHECKS) {
    return { skipped: "dev_skip", reports: [] };
  }
  if (running) {
    return { skipped: "already_running", reports: [] };
  }
  running = true;

  const deps = options.deps ?? defaultDomainVerifyDeps;
  const now = options.now ?? new Date();
  const client = await adminPool.connect();
  let releaseError: Error | undefined;

  try {
    const { rows } = await client.query<{ locked: boolean }>(
      "SELECT pg_try_advisory_lock(hashtext($1)) AS locked",
      [ADVISORY_LOCK_NAME]
    );
    if (!rows[0]?.locked) {
      return { skipped: "locked_elsewhere", reports: [] };
    }

    try {
      const dueBefore = new Date(
        now.getTime() - DOMAIN_RECHECK_INTERVAL_MS + DUE_SLACK_MS
      );
      const conditions = [
        inArray(tenants.domainStatus, [...RECHECK_STATUSES]),
        isNotNull(tenants.customDomain),
        isNotNull(tenants.domainVerificationToken),
        or(
          isNull(tenants.domainCheckedAt),
          lt(tenants.domainCheckedAt, dueBefore)
        ),
      ];
      if (options.tenantIds) {
        if (options.tenantIds.length === 0) return { reports: [] };
        conditions.push(inArray(tenants.id, options.tenantIds));
      }

      const candidates = await adminDb
        .select({
          id: tenants.id,
          customDomain: tenants.customDomain,
          domainVerificationToken: tenants.domainVerificationToken,
          domainCheckedAt: tenants.domainCheckedAt,
        })
        .from(tenants)
        .where(and(...conditions));

      const reports: TenantRecheckReport[] = [];
      // Sequential on purpose: each probe is bounded to 5 s and the pass
      // runs every 6 hours, so throughput is not a concern.
      for (const c of candidates) {
        const candidate: RecheckCandidate = {
          id: c.id,
          customDomain: c.customDomain!,
          domainVerificationToken: c.domainVerificationToken!,
          domainCheckedAt: c.domainCheckedAt,
        };
        try {
          reports.push(await recheckTenantDomain(candidate, deps, now));
        } catch (err) {
          console.error(
            `[domain-recheck] check for ${candidate.customDomain} failed:`,
            err
          );
          reports.push({
            tenantId: c.id,
            domain: candidate.customDomain,
            result: "error",
          });
        }
      }
      return { reports };
    } finally {
      try {
        await client.query("SELECT pg_advisory_unlock(hashtext($1))", [
          ADVISORY_LOCK_NAME,
        ]);
      } catch (err) {
        // Do not return a connection that may still hold the lock.
        releaseError = err as Error;
      }
    }
  } finally {
    client.release(releaseError);
    running = false;
  }
}

let recheckInterval: ReturnType<typeof setInterval> | null = null;

export function startDomainRecheckJob(): void {
  if (recheckInterval) return;
  if (env.DEV_SKIP_DOMAIN_CHECKS) {
    console.warn(
      "[domain-recheck] DEV_SKIP_DOMAIN_CHECKS is on; domain re-verification job disabled"
    );
    return;
  }

  const tick = () => {
    void runDomainRecheck().catch((err) =>
      console.error("[domain-recheck] run failed:", err)
    );
  };

  // Domains are only rechecked when due, so a run at startup is safe.
  tick();
  recheckInterval = setInterval(tick, DOMAIN_RECHECK_INTERVAL_MS);
}

export function stopDomainRecheckJob(): void {
  if (recheckInterval) {
    clearInterval(recheckInterval);
    recheckInterval = null;
  }
}
