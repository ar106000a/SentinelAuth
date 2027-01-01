/**
 * What people do to their own account besides two-factor: change the password,
 * and see and end their sessions. The same for users of customers' apps and for
 * the customers' own dashboard logins.
 */
import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import { otpTokens, sessions, tenantSessions } from "../db/schema";
import { resetAccountLimits, resetLoginLimits } from "../lib/account-limits";
import { deviceName } from "../lib/device-name";
import { hashPassword } from "../utils/crypto";
import { NotFoundError, ValidationError } from "../utils/error";
import { isUuid } from "../utils/sql";
import { MIN_PASSWORD_LENGTH as CUSTOMER_MIN_LENGTH } from "../validators/tenant.validator";
import {
  cancelOpenSteps,
  endSessions,
  findAccount,
  inTransaction,
  logEvent,
  ownedBy,
  setPassword,
  type Account,
  type Db,
  type Visitor,
} from "./account";
import { assertPasswordAllowed } from "./signup-code.service";
import {
  notifyOwner,
  proofStillHolds,
  proveOwner,
  requireAccount,
  type Proof,
} from "./two-factor.service";
import { MIN_PASSWORD_LENGTH as USER_MIN_LENGTH } from "./user.service";
import { emitEvent } from "./webhook-events.service";

/**
 * Also sets the first password of someone who signs in with Google: their
 * proof is an emailed code. Every session but `sessionId` ends.
 */
export async function changePassword(
  account: Account,
  sessionId: string,
  { newPassword, ...proof }: Proof & { newPassword: string },
  visitor: Visitor
): Promise<void> {
  // Before the proof, so that a refused password doesn't use up a code.
  if (newPassword === proof.password) {
    throw new ValidationError("Choose a password that differs from this one.");
  }
  await assertPasswordAllowed(
    newPassword,
    account.userId === null ? CUSTOMER_MIN_LENGTH : USER_MIN_LENGTH
  );
  const state = await requireAccount(account);
  const emailCodeId = await proveOwner(account, state, proof);
  const passwordHash = await hashPassword(newPassword);

  await inTransaction(account, async (db) => {
    await proofStillHolds(db, account, state, emailCodeId);
    await setPassword(db, account, passwordHash);
    // Codes that are on their way could undo it.
    await db
      .update(otpTokens)
      .set({ usedAt: new Date() })
      .where(
        and(
          ownedBy(otpTokens, account),
          eq(otpTokens.type, "password_reset"),
          isNull(otpTokens.usedAt)
        )
      );
    await cancelOpenSteps(db, account);
    await endSessions(db, account, { except: sessionId });
    await logEvent(db, account, "password_changed", visitor);
    const { tenantId, userId } = account;
    if (userId !== null) {
      await emitEvent(db, { tenantId, userId }, "user.password_changed", {});
    }
  });
  await resetLoginLimits({
    to: account.userId === null ? "dashboard" : account.tenantId,
    email: state.email,
  });
  await resetAccountLimits(account);
  notifyOwner(account, { kind: "password_changed" }, visitor);
}

export interface SessionEntry {
  id: string;
  /** The one that asks. */
  current: boolean;
  /** For people to recognise it by, such as "Chrome on macOS". */
  device: string;
  /** Where it signed in from. */
  ipAddress: string | null;
  createdAt: Date;
  /** When its tokens were last renewed. Not known for dashboard sessions. */
  lastUsedAt: Date | null;
}

/** The account's open sessions, the one that asks first, then the latest. */
export async function listSessions(
  account: Account,
  currentId: string
): Promise<SessionEntry[]> {
  const rows = await inTransaction(account, (db) => openSessions(db, account));
  return rows
    .map(({ userAgent, ...session }) => ({
      ...session,
      current: session.id === currentId,
      device: deviceName(userAgent),
    }))
    .sort((a, b) => Number(b.current) - Number(a.current));
}

async function openSessions(db: Db, account: Account) {
  const now = new Date();
  if (account.userId === null) {
    const rows = await db
      .select({
        id: tenantSessions.id,
        userAgent: tenantSessions.userAgent,
        ipAddress: tenantSessions.ipAddress,
        createdAt: tenantSessions.createdAt,
        expiresAt: tenantSessions.expiresAt,
      })
      .from(tenantSessions)
      .where(eq(tenantSessions.tenantId, account.tenantId))
      .orderBy(desc(tenantSessions.createdAt));
    return rows
      .filter(({ expiresAt }) => expiresAt > now)
      .map(({ expiresAt: _, ...row }) => ({ ...row, lastUsedAt: null }));
  }

  const rows = await db
    .select({
      id: sessions.id,
      userAgent: sessions.userAgent,
      ipAddress: sessions.ipAddress,
      createdAt: sessions.createdAt,
      lastUsedAt: sessions.lastUsedAt,
      expiresAt: sessions.expiresAt,
      idleUntil: sessions.refreshIdleExpiresAt,
      lastsUntil: sessions.refreshAbsoluteExpiresAt,
    })
    .from(sessions)
    .where(and(ownedBy(sessions, account), eq(sessions.isRevoked, false)))
    .orderBy(desc(sessions.createdAt));
  return rows
    .filter(({ expiresAt, idleUntil, lastsUntil }) =>
      // `expiresAt` is only the access token's end.
      idleUntil && lastsUntil
        ? idleUntil > now && lastsUntil > now
        : expiresAt > now
    )
    .map(({ expiresAt: _, idleUntil: __, lastsUntil: ___, ...row }) => ({
      ...row,
      lastUsedAt: row.lastUsedAt ?? row.createdAt,
    }));
}

/** Ends one of the account's sessions. */
export async function endSession(
  account: Account,
  sessionId: string,
  visitor: Visitor
): Promise<void> {
  const ended = await endListed(account, visitor, (open) =>
    isUuid(sessionId) ? open.filter((id) => id === sessionId) : []
  );
  if (ended === 0) throw new NotFoundError("Session");
}

/** Ends every session but the one that asks. Returns how many that were. */
export const endOtherSessions = (
  account: Account,
  currentId: string,
  visitor: Visitor
): Promise<number> =>
  endListed(account, visitor, (open) => open.filter((id) => id !== currentId));

async function endListed(
  account: Account,
  visitor: Visitor,
  pick: (openIds: string[]) => string[]
): Promise<number> {
  return inTransaction(account, async (db) => {
    // A sign-in that is being finished waits, and is then in the list.
    await findAccount(db, account, true);
    const ids = pick((await openSessions(db, account)).map(({ id }) => id));
    if (ids.length === 0) return 0;
    if (account.userId === null) {
      await db.delete(tenantSessions).where(inArray(tenantSessions.id, ids));
    } else {
      await db
        .update(sessions)
        .set({ isRevoked: true })
        .where(and(ownedBy(sessions, account), inArray(sessions.id, ids)));
    }
    await logEvent(db, account, "session_ended", visitor, {
      count: ids.length,
    });
    return ids.length;
  });
}
