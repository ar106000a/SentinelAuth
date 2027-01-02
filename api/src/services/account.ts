/**
 * An account someone signs in to with a password and two-factor: a user of a
 * customer's app, or (`userId` null) the customer's own dashboard login. Both
 * follow the same rules, so what depends on the table is kept here.
 */
import { randomBytes } from "crypto";
import {
  and,
  eq,
  inArray,
  isNull,
  ne,
  type AnyColumn,
  type SQL,
} from "drizzle-orm";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import type { PoolClient } from "pg";
import { adminDb } from "../db";
import {
  mfaEnrollments,
  otpTokens,
  recoveryCodes,
  riskLogs,
  sessions,
  tenants,
  tenantSessions,
  users,
} from "../db/schema";
import { withTenant } from "../db/with-tenant";
import { env } from "../config/env";
import type { Account } from "../lib/account-limits";
import { hashPassword } from "../utils/crypto";
import { ForbiddenError } from "../utils/error";

export type { Account };

export type Db = Pick<
  NodePgDatabase<Record<string, unknown>>,
  "select" | "insert" | "update" | "delete"
>;

export interface AccountState {
  email: string;
  /** Null: they only sign in with Google. */
  passwordHash: string | null;
  mfaEnabled: boolean;
  mfaSecret: string | null;
  frozenAt: Date | null;
}

/** The account's rows in a table that has both columns. */
export const ownedBy = (
  table: { tenantId: AnyColumn; userId: AnyColumn },
  { tenantId, userId }: Account
): SQL =>
  and(
    eq(table.tenantId, tenantId),
    userId === null ? isNull(table.userId) : eq(table.userId, userId)
  )!;

/** Users go through row-level security; customers have no access there. */
export function inTransaction<T>(
  { tenantId, userId }: Account,
  work: (db: Db) => Promise<T>
): Promise<T> {
  return userId === null
    ? adminDb.transaction((tx) => work(tx))
    : withTenant(tenantId, (client: PoolClient) => work(drizzle(client)));
}

/**
 * With `lock`, nobody else can change the account until the transaction ends:
 * a sign-in, a password reset and a change to two-factor wait for each other.
 */
export async function findAccount(
  db: Db,
  { tenantId, userId }: Account,
  lock = false
): Promise<AccountState | null> {
  const table = userId === null ? tenants : users;
  const query = db
    .select({
      email: userId === null ? tenants.adminEmail : users.email,
      passwordHash: table.passwordHash,
      mfaEnabled: table.mfaEnabled,
      mfaSecret: table.mfaSecret,
      frozenAt: table.frozenAt,
    })
    .from(table)
    .where(
      userId === null
        ? eq(tenants.id, tenantId)
        : and(eq(users.id, userId), eq(users.tenantId, tenantId))
    )
    .limit(1);
  const [found] = lock ? await query.for("no key update") : await query;
  return (found as AccountState | undefined) ?? null;
}

export async function updateAccount(
  db: Db,
  { tenantId, userId }: Account,
  change: Partial<Omit<AccountState, "email" | "passwordHash">>
): Promise<void> {
  const set = { ...change, updatedAt: new Date() };
  if (userId === null) {
    await db.update(tenants).set(set).where(eq(tenants.id, tenantId));
  } else {
    await db
      .update(users)
      .set(set)
      .where(and(eq(users.id, userId), eq(users.tenantId, tenantId)));
  }
}

export async function setPassword(
  db: Db,
  { tenantId, userId }: Account,
  passwordHash: string
): Promise<void> {
  const set = { passwordHash, updatedAt: new Date() };
  if (userId === null) {
    await db.update(tenants).set(set).where(eq(tenants.id, tenantId));
  } else {
    await db
      .update(users)
      .set(set)
      .where(and(eq(users.id, userId), eq(users.tenantId, tenantId)));
  }
}

/** From here on only "forgot password" gives the account a password. */
export async function clearPassword(db: Db, account: Account): Promise<void> {
  if (account.userId === null) {
    // The column is never empty, so: a password that nobody knows.
    const passwordHash = await hashPassword(randomBytes(32).toString("hex"));
    await db
      .update(tenants)
      .set({ passwordHash })
      .where(eq(tenants.id, account.tenantId));
  } else {
    await db
      .update(users)
      .set({ passwordHash: null })
      .where(
        and(eq(users.id, account.userId), eq(users.tenantId, account.tenantId))
      );
  }
}

/** All of them, or all but the one someone is using to ask for it. */
export async function endSessions(
  db: Db,
  account: Account,
  { except }: { except?: string } = {}
): Promise<void> {
  if (account.userId === null) {
    await db
      .delete(tenantSessions)
      .where(
        and(
          eq(tenantSessions.tenantId, account.tenantId),
          except === undefined ? undefined : ne(tenantSessions.id, except)
        )
      );
  } else {
    await db
      .update(sessions)
      .set({ isRevoked: true })
      .where(
        and(
          ownedBy(sessions, account),
          except === undefined ? undefined : ne(sessions.id, except)
        )
      );
  }
}

/** Sign-ins that still wait for their second step, and unfinished changes. */
export async function cancelOpenSteps(db: Db, account: Account): Promise<void> {
  await db
    .update(otpTokens)
    .set({ usedAt: new Date() })
    .where(
      and(
        ownedBy(otpTokens, account),
        inArray(otpTokens.type, ["mfa_challenge", "mfa_fallback", "mfa_proof"]),
        isNull(otpTokens.usedAt)
      )
    );
  await db.delete(mfaEnrollments).where(ownedBy(mfaEnrollments, account));
}

export async function removeRecoveryCodes(
  db: Db,
  account: Account
): Promise<void> {
  await db.delete(recoveryCodes).where(ownedBy(recoveryCodes, account));
}

/** Who did it, for the audit log and the emails. */
export interface Visitor {
  ipAddress?: string | null;
  userAgent?: string | null;
}

/** The customer's own events have a name of their own: they aren't a user's. */
export async function logEvent(
  db: Db,
  { tenantId, userId }: Account,
  eventType: string,
  visitor: Visitor = {},
  features: Record<string, unknown> | null = null
): Promise<void> {
  await db.insert(riskLogs).values({
    tenantId,
    userId,
    eventType: userId === null ? `tenant_${eventType}` : eventType,
    mfaTriggered: false,
    ipAddress: visitor.ipAddress ?? null,
    userAgent: visitor.userAgent ?? null,
    features,
  });
}

/** Only for someone who already gave the right password. */
export const accountBlocked = () =>
  new ForbiddenError(
    "This account can't sign in, because the app's team blocked it. Contact the app's support.",
    "ACCOUNT_BLOCKED"
  );

/** Only for someone who already gave the right password. */
export function accountFrozen({ userId }: Pick<Account, "userId">) {
  return new ForbiddenError(
    "This account is frozen, because someone reported a sign-in that wasn't theirs. " +
      (userId === null
        ? `Contact us to get it back: ${env.DASHBOARD_URL}/contact`
        : "Contact the app's support to get it back."),
    "ACCOUNT_FROZEN"
  );
}
