/**
 * What the owner of this SentinelAuth server can see and do about customers'
 * accounts. Every route in front of it goes through ownerAuth.
 */
import {
  and,
  asc,
  desc,
  eq,
  ilike,
  isNotNull,
  isNull,
  or,
  sql,
} from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import { adminDb } from "../db";
import {
  tenants,
  userIdentities,
  users,
  type PlanId,
  type Tenant,
} from "../db/schema";
import { env } from "../config/env";
import { accountKey, limitWrongAnswers } from "../lib/account-limits";
import {
  AuthenticationError,
  ConflictError,
  NotFoundError,
} from "../utils/error";
import { escapeLike, isUuid } from "../utils/sql";
import { cancelOpenSteps, endSessions, logEvent } from "./account";
import { deletionDate } from "./account-status";
import { isLivePaddleStatus } from "./billing.service";
import { verifyTotpCode } from "./two-factor.service";
import { getVisits, type Visits } from "./visits.service";

/** The owner's login, or null when this customer isn't the owner. */
export async function findOwner(
  tenantId: string
): Promise<Pick<Tenant, "mfaEnabled" | "mfaSecret"> | null> {
  if (!env.OWNER_EMAIL) return null;
  const [owner] = await adminDb
    .select({ mfaEnabled: tenants.mfaEnabled, mfaSecret: tenants.mfaSecret })
    .from(tenants)
    .where(
      and(
        eq(tenants.id, tenantId),
        eq(tenants.adminEmail, env.OWNER_EMAIL),
        eq(tenants.isVerified, true)
      )
    );
  return owner ?? null;
}

/** Throws unless `code` is what the owner's authenticator app shows now. */
export async function checkOwnerCode(
  ownerId: string,
  mfaSecret: string,
  code: string
): Promise<void> {
  const account = { tenantId: ownerId, userId: null };
  await limitWrongAnswers(account, async () => {
    if (!(await verifyTotpCode(accountKey(account), mfaSecret, code))) {
      throw new AuthenticationError("Invalid authentication code");
    }
  });
}

// ─── Seeing ───────────────────────────────────────────────────────────────────

export interface OwnerOverview {
  /** With a confirmed email. */
  customers: number;
  /** Of those, how many signed up in the last 7 days. */
  newCustomers: number;
  users: number;
  visits: Visits;
}

export async function getOwnerOverview(): Promise<OwnerOverview> {
  const [[counts], [{ total }], visits] = await Promise.all([
    adminDb
      .select({
        customers: sql<number>`count(*)::int`,
        newCustomers: sql<number>`(count(*) FILTER (WHERE ${tenants.createdAt} > NOW() - INTERVAL '7 days'))::int`,
      })
      .from(tenants)
      .where(eq(tenants.isVerified, true)),
    adminDb.select({ total: sql<number>`count(*)::int` }).from(users),
    getVisits(),
  ]);
  return { ...counts, users: total, visits };
}

export const ACCOUNT_STATES = [
  "active",
  "unverified",
  "suspended",
  "closed",
] as const;

const IN_STATE: Record<(typeof ACCOUNT_STATES)[number], SQL | undefined> = {
  active: and(
    eq(tenants.isVerified, true),
    isNull(tenants.suspendedAt),
    isNull(tenants.closedAt)
  ),
  unverified: and(eq(tenants.isVerified, false), isNull(tenants.closedAt)),
  suspended: and(isNotNull(tenants.suspendedAt), isNull(tenants.closedAt)),
  closed: isNotNull(tenants.closedAt),
};

export interface AccountFilters {
  search?: string;
  status?: (typeof ACCOUNT_STATES)[number];
  page: number;
  limit: number;
}

export interface CustomerAccount {
  id: string;
  name: string;
  adminEmail: string;
  isVerified: boolean;
  mfaEnabled: boolean;
  plan: PlanId;
  /** Paddle charges for it until the subscription is cancelled there. */
  paysWithPaddle: boolean;
  userCount: number;
  /** Of any of their users. */
  lastSignInAt: Date | null;
  createdAt: Date;
  suspendedAt: Date | null;
  closedAt: Date | null;
  deletesAt: Date | null;
  isOwner: boolean;
}

const keepsPaying = (t: Pick<Tenant, "paddleStatus" | "planEndsAt">) =>
  isLivePaddleStatus(t.paddleStatus) && t.planEndsAt === null;

export async function listAccounts({
  search,
  status,
  page,
  limit,
}: AccountFilters) {
  const text = search && `%${escapeLike(search)}%`;
  const where = and(
    status && IN_STATE[status],
    text
      ? or(ilike(tenants.name, text), ilike(tenants.adminEmail, text))
      : undefined
  );
  // Drizzle leaves table names out here, so the inner queries name them.
  const rows = await adminDb
    .select({
      id: tenants.id,
      name: tenants.name,
      adminEmail: tenants.adminEmail,
      isVerified: tenants.isVerified,
      mfaEnabled: tenants.mfaEnabled,
      plan: tenants.plan,
      paddleStatus: tenants.paddleStatus,
      planEndsAt: tenants.planEndsAt,
      createdAt: tenants.createdAt,
      suspendedAt: tenants.suspendedAt,
      closedAt: tenants.closedAt,
      userCount: sql<number>`(SELECT count(*)::int FROM users u WHERE u.tenant_id = "tenants"."id")`,
      lastSignInAt:
        sql`(SELECT max(u.last_login_at) FROM users u WHERE u.tenant_id = "tenants"."id")`.mapWith(
          users.lastLoginAt
        ) as SQL<Date | null>,
    })
    .from(tenants)
    .where(where)
    .orderBy(desc(tenants.createdAt), tenants.id)
    .limit(limit)
    .offset((page - 1) * limit);
  const [{ total }] = await adminDb
    .select({ total: sql<number>`count(*)::int` })
    .from(tenants)
    .where(where);

  const entries: CustomerAccount[] = rows.map(
    ({ paddleStatus, planEndsAt, ...account }) => ({
      ...account,
      paysWithPaddle: keepsPaying({ paddleStatus, planEndsAt }),
      deletesAt: account.closedAt && deletionDate(account.closedAt),
      isOwner: account.adminEmail === env.OWNER_EMAIL,
    })
  );
  return {
    entries,
    total,
    page,
    limit,
    totalPages: Math.ceil(total / limit),
  };
}

// ─── Changing ─────────────────────────────────────────────────────────────────

const refuse = (message: string, code?: string) =>
  new ConflictError(message, code);

/** What each change needs, what it sets, and its name in the audit log. */
const CHANGES = {
  suspend: {
    event: "suspended",
    check(t: Tenant) {
      if (t.closedAt) throw refuse("This account is closed already.");
      if (t.suspendedAt) throw refuse("This account is suspended already.");
    },
    set: () => ({ suspendedAt: new Date() }),
  },
  resume: {
    event: "resumed",
    check(t: Tenant) {
      if (!t.suspendedAt) throw refuse("This account isn't suspended.");
    },
    set: () => ({ suspendedAt: null }),
  },
  close: {
    event: "closed",
    check(t: Tenant) {
      if (t.closedAt) throw refuse("This account is closed already.");
      if (keepsPaying(t)) {
        throw refuse(
          "This customer pays for Pro. Cancel the subscription in Paddle first, or they keep paying.",
          "PLAN_STILL_PAID"
        );
      }
    },
    set: () => ({ closedAt: new Date() }),
  },
  reopen: {
    event: "reopened",
    check(t: Tenant) {
      if (!t.closedAt) throw refuse("This account isn't closed.");
    },
    set: () => ({ closedAt: null }),
  },
} as const;

export type AccountChange = keyof typeof CHANGES;
export const ACCOUNT_CHANGES = Object.keys(CHANGES) as AccountChange[];

export async function changeAccount(
  tenantId: string,
  change: AccountChange
): Promise<{ deletesAt: Date | null }> {
  if (!isUuid(tenantId)) throw new NotFoundError("Account");
  const { event, check, set } = CHANGES[change];
  const account = { tenantId, userId: null };

  return adminDb.transaction(async (tx) => {
    // Locked: a login that is being finished right now waits and is refused,
    // or its session is deleted below.
    const [tenant] = await tx
      .select()
      .from(tenants)
      .where(eq(tenants.id, tenantId))
      .for("update");
    if (!tenant) throw new NotFoundError("Account");
    if (tenant.adminEmail === env.OWNER_EMAIL) {
      throw refuse("This is your own account.");
    }
    check(tenant);

    const [{ closedAt }] = await tx
      .update(tenants)
      .set({ ...set(), updatedAt: new Date() })
      .where(eq(tenants.id, tenantId))
      .returning({ closedAt: tenants.closedAt });
    if (change === "suspend" || change === "close") {
      await cancelOpenSteps(tx, account);
      await endSessions(tx, account);
    }
    // No visitor: the customer reads this log, and it would be the owner's
    // address.
    await logEvent(tx, account, event);
    return { deletesAt: closedAt && deletionDate(closedAt) };
  });
}

// ─── Exporting ────────────────────────────────────────────────────────────────

/** Everything a customer needs to move their users elsewhere, but passwords. */
export async function exportUsers(tenantId: string) {
  if (!isUuid(tenantId)) throw new NotFoundError("Account");
  const [tenant] = await adminDb
    .select({ name: tenants.name })
    .from(tenants)
    .where(eq(tenants.id, tenantId));
  if (!tenant) throw new NotFoundError("Account");

  const rows = await adminDb
    .select({
      id: users.id,
      email: users.email,
      emailVerified: users.isVerified,
      hasPassword: sql<boolean>`${users.passwordHash} IS NOT NULL`,
      twoFactor: users.mfaEnabled,
      googleId: userIdentities.subject,
      createdAt: users.createdAt,
      lastSignInAt: users.lastLoginAt,
    })
    .from(users)
    .leftJoin(
      userIdentities,
      and(
        eq(userIdentities.userId, users.id),
        eq(userIdentities.provider, "google")
      )
    )
    .where(eq(users.tenantId, tenantId))
    .orderBy(asc(users.createdAt), users.id);
  await logEvent(
    adminDb,
    { tenantId, userId: null },
    "exported",
    {},
    {
      users: rows.length,
    }
  );
  return { app: tenant.name, exportedAt: new Date(), users: rows };
}
