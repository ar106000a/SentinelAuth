import { and, desc, eq, ilike, inArray, sql } from "drizzle-orm";
import { riskLogs, users } from "../db/schema";
import { adminDb } from "../db";
import { resetLoginLimits } from "../lib/account-limits";
import { escapeLike, isUuid } from "../utils/sql";
import { NotFoundError } from "../utils/error";
import {
  cancelOpenSteps,
  endSessions,
  findAccount,
  inTransaction,
  logEvent,
  type Db,
  type Visitor,
} from "./account";
import {
  proofStillHolds,
  proveOwner,
  requireAccount,
  resetTwoFactor,
  type Proof,
} from "./two-factor.service";
import { emitEvent } from "./webhook-events.service";

//List users
export interface UserListFeatures {
  search?: string;
  page: number;
  limit: number;
}
export interface UserListEntry {
  id: string;
  email: string;
  isVerified: boolean;
  mfaEnabled: boolean;
  /** "This wasn't me": nobody can sign in until the app's owner helps. */
  frozen: boolean;
  /** The app's owner keeps them out. */
  blocked: boolean;
  lastLoginAt: Date | null;
  lastLoginIp: string | null;
  createdAt: Date;
}
export interface UserListPage {
  entries: UserListEntry[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export async function listTenantUsers(
  tenantId: string,
  filters: UserListFeatures
): Promise<UserListPage> {
  const { search, page, limit } = filters;
  const offset = (page - 1) * limit;

  const conditions = [eq(users.tenantId, tenantId)];
  if (search) {
    conditions.push(ilike(users.email, `%${escapeLike(search)}%`));
  }
  const where = and(...conditions);
  const entries = await adminDb
    .select({
      id: users.id,
      email: users.email,
      isVerified: users.isVerified,
      mfaEnabled: users.mfaEnabled,
      frozen: sql<boolean>`${users.frozenAt} IS NOT NULL`,
      blocked: sql<boolean>`${users.blockedAt} IS NOT NULL`,
      lastLoginAt: users.lastLoginAt,
      lastLoginIp: users.lastLoginIp,
      createdAt: users.createdAt,
    })
    .from(users)
    .where(where)
    .orderBy(desc(users.createdAt))
    .limit(limit)
    .offset(offset);

  const [{ count }] = await adminDb
    .select({ count: sql<number>`count(*)::int` })
    .from(users)
    .where(where);

  return {
    entries,
    total: count,
    page,
    limit,
    totalPages: Math.ceil(count / limit),
  };
}

/**
 * For users who are being deleted. What happened stays in the tenant's security
 * history. Who it was, from where and with which browser does not.
 */
export async function forgetInLogs(db: Db, userIds: string[]): Promise<void> {
  await db
    .update(riskLogs)
    .set({
      userId: null,
      ipAddress: null,
      userAgent: null,
      fingerprint: null,
      geoLat: null,
      geoLng: null,
      features: null,
    })
    .where(inArray(riskLogs.userId, userIds));
}

//Deleting user
export interface GdprDeleteResult {
  userId: string;
  message: string;
}
export async function gdprDeleteUser(
  tenantId: string,
  userId: string,
  /** Runs once nobody else can change the user any more. Throw to stop. */
  beforeDelete?: (tx: Db) => Promise<void>
): Promise<GdprDeleteResult> {
  if (!isUuid(userId)) throw new NotFoundError("User");

  const email = await adminDb.transaction(async (tx) => {
    const belongsToUser = and(
      eq(users.id, userId),
      eq(users.tenantId, tenantId)
    );
    // Locked first: a sign-in that is being finished right now waits, and is
    // then refused, so it can't leave anything behind.
    const [user] = await tx
      .select({ email: users.email, isVerified: users.isVerified })
      .from(users)
      .where(belongsToUser)
      .limit(1)
      .for("update");
    if (!user) throw new NotFoundError("User");
    await beforeDelete?.(tx);

    await forgetInLogs(tx, [userId]);

    // Sessions, codes, devices and linked Google accounts go with the user.
    await tx.delete(users).where(belongsToUser);

    await tx.insert(riskLogs).values({
      tenantId,
      userId: null,
      eventType: "gdpr_user_deleted",
      mfaTriggered: false,
    });
    // The app never heard of those who didn't confirm their email.
    if (user.isVerified) {
      await emitEvent(tx, { tenantId, userId }, "user.deleted", {});
    }
    return user.email;
  });
  // Where they signed in from.
  await resetLoginLimits({ to: tenantId, email });

  return {
    userId,
    message: "The user and their personal data were permanently deleted.",
  };
}

/** Users deleting their own account, which app stores ask of every app. */
export async function deleteOwnAccount(
  tenantId: string,
  userId: string,
  proof: Proof
): Promise<void> {
  const account = { tenantId, userId };
  const state = await requireAccount(account);
  const emailCodeId = await proveOwner(account, state, proof);
  await gdprDeleteUser(tenantId, userId, (tx) =>
    proofStillHolds(tx, account, state, emailCodeId)
  );
}

/**
 * Keeps a user out, or lets them in again. Blocking ends their sessions and the
 * sign-ins they haven't finished. Access tokens that an app's own server checks
 * with the public key are good until they expire, 15 minutes at most.
 */
export async function setUserBlocked(
  tenantId: string,
  userId: string,
  blocked: boolean,
  visitor: Visitor
): Promise<void> {
  if (!isUuid(userId)) throw new NotFoundError("User");
  const account = { tenantId, userId };
  await inTransaction(account, async (db) => {
    const isUser = and(eq(users.id, userId), eq(users.tenantId, tenantId));
    // Locked: a sign-in that is being finished right now waits and is refused,
    // or is done and its session ends below.
    const [user] = await db
      .select({ blockedAt: users.blockedAt })
      .from(users)
      .where(isUser)
      .limit(1)
      .for("no key update");
    if (!user) throw new NotFoundError("User");
    if ((user.blockedAt !== null) === blocked) return;

    await db
      .update(users)
      .set({ blockedAt: blocked ? new Date() : null, updatedAt: new Date() })
      .where(isUser);
    if (blocked) {
      await cancelOpenSteps(db, account);
      await endSessions(db, account);
    }
    await logEvent(
      db,
      account,
      blocked ? "user_blocked" : "user_unblocked",
      visitor
    );
    await emitEvent(
      db,
      account,
      blocked ? "user.blocked" : "user.unblocked",
      {}
    );
  });
}

/**
 * For a user who lost their phone and recovery codes, or whose account is
 * frozen. The customer has checked who is asking; `proof` shows that this is
 * the customer, and not just someone at their open dashboard.
 */
export async function resetUserTwoFactor(
  tenantId: string,
  userId: string,
  proof: Proof,
  visitor: Visitor
): Promise<{ wasFrozen: boolean }> {
  const user = { tenantId, userId };
  if (!isUuid(userId) || !(await findAccount(adminDb, user))) {
    throw new NotFoundError("User");
  }
  const customer = { tenantId, userId: null };
  await proveOwner(customer, await requireAccount(customer), proof);
  return resetTwoFactor(user, { visitor });
}
