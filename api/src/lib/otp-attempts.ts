import { adminDb } from "../db/index";
import { otpTokens } from "../db/schema/index";
import { and, desc, eq, isNull, lt, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { AuthenticationError } from "../utils/error";
import { hashOtp, timingSafeEqual } from "../utils/crypto";

export const MAX_ATTEMPTS = 5;

/** How long an emailed sign-in code works, as the email says. */
export const SIGN_IN_CODE_MS = 10 * 60 * 1000;

type AnyDb = Pick<NodePgDatabase<Record<string, unknown>>, "update">;

/**
 * The one answer to an emailed code that doesn't work, whether it is wrong,
 * expired or used up, or the address has no account at all: anything more
 * exact would tell a stranger who has an account.
 */
export function codeRefused(): AuthenticationError {
  return new AuthenticationError(
    "That code is wrong or has expired. Check it, or ask for a new one."
  );
}

/**
 * Checks what someone typed against the code last emailed to an account
 * (`userId` null: a customer's own). Returns the stored code's id, for
 * consumeToken() in the same transaction as what the code is for; throws
 * codeRefused() if it doesn't work. Five wrong tries use a code up.
 */
export async function checkEmailedCode(params: {
  tenantId: string;
  userId: string | null;
  type: "email_verification" | "password_reset" | "mfa_proof";
  code: string;
}): Promise<string> {
  const { tenantId, userId, type, code } = params;
  const [token] = await adminDb
    .select({ id: otpTokens.id, tokenHash: otpTokens.tokenHash })
    .from(otpTokens)
    .where(
      and(
        eq(otpTokens.tenantId, tenantId),
        userId === null
          ? isNull(otpTokens.userId)
          : eq(otpTokens.userId, userId),
        eq(otpTokens.type, type),
        isNull(otpTokens.usedAt),
        sql`${otpTokens.expiresAt} > NOW()`
      )
    )
    .orderBy(desc(otpTokens.createdAt))
    .limit(1);
  if (!token) throw codeRefused();

  // Counted before the check, so guesses sent at the same moment all count.
  const attempts = await chargeAttempt(token.id);
  if (attempts === null) throw codeRefused();
  if (!timingSafeEqual(hashOtp(code), token.tokenHash)) {
    if (attempts >= MAX_ATTEMPTS) await revokeToken(token.id);
    throw codeRefused();
  }
  // A right code isn't a try: the new password that came with it may still be
  // refused, and then the same code has to work again.
  await adminDb
    .update(otpTokens)
    .set({ attempts: sql`${otpTokens.attempts} - 1` })
    .where(eq(otpTokens.id, token.id));
  return token.id;
}

/**
 * Atomically increments the attempts counter on adminDb for active tokens where attempts < MAX_ATTEMPTS.
 * Returns the new attempts count, or null if no row was updated (token used, not found, or exhausted).
 */
export async function chargeAttempt(tokenId: string): Promise<number | null> {
  const result = await adminDb
    .update(otpTokens)
    .set({
      attempts: sql`${otpTokens.attempts} + 1`,
    })
    .where(
      and(
        eq(otpTokens.id, tokenId),
        isNull(otpTokens.usedAt),
        lt(otpTokens.attempts, MAX_ATTEMPTS)
      )
    )
    .returning({ attempts: otpTokens.attempts });

  if (result.length === 0) {
    return null;
  }
  return result[0].attempts;
}

/**
 * Revokes a token by setting used_at = now() via adminDb.
 */
export async function revokeToken(tokenId: string): Promise<void> {
  await adminDb
    .update(otpTokens)
    .set({ usedAt: new Date() })
    .where(eq(otpTokens.id, tokenId));
}

/**
 * Atomically consumes a token by setting used_at = now() WHERE used_at IS NULL.
 * Returns the token ID if consumed, or null if already used. With `db`, as part
 * of that transaction.
 */
export async function consumeToken(
  tokenId: string,
  db: AnyDb = adminDb
): Promise<string | null> {
  const result = await db
    .update(otpTokens)
    .set({ usedAt: new Date() })
    .where(and(eq(otpTokens.id, tokenId), isNull(otpTokens.usedAt)))
    .returning({ id: otpTokens.id });

  if (result.length === 0) {
    return null;
  }
  return result[0].id;
}
