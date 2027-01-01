/**
 * refresh-issuance.service.ts
 *
 * One helper that issues refresh credentials and owns body-mode rotation.
 * Called by both loginUser (auth.service.ts) and verifyMfaChallenge (mfa.service.ts).
 *
 * The mode is per tenant and per request (see lib/transport.ts:
 * computeTransportContext). Cookie mode needs a verified custom domain
 * served on the request host; everything else uses body mode.
 *
 * Cookie mode:
 *   Returns the refresh JWT directly — the route handler sets the cookie.
 *
 * Body mode:
 *   Creates the family and first history row, returns refresh JWT in result
 *   so the route can include it in JSON response body (no cookie).
 *
 * Sessions that began in a customer's mobile app last longer and survive a lost
 * answer. The mark for that is in the signed token and is copied on every
 * rotation. It never comes from the refresh request: anyone can send an app id.
 */
import { PoolClient } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import * as schema from "../db/schema/index";
import { eq, and } from "drizzle-orm";
import { env } from "../config/env";
import { hashToken, signRefreshToken } from "../utils/jwt";
import { encryptSuccessor, decryptSuccessor } from "../utils/crypto";
import { AuthenticationError } from "../utils/error";

function parseTtlMs(ttl: string): number {
  const unit = ttl.slice(-1);
  const value = parseInt(ttl.slice(0, -1), 10);
  switch (unit) {
    case "m":
      return value * 60 * 1000;
    case "h":
      return value * 60 * 60 * 1000;
    case "d":
      return value * 24 * 60 * 60 * 1000;
    default:
      return 7 * 24 * 60 * 60 * 1000;
  }
}

/** How long a session lasts without use, and in any case. */
const sessionLimits = (isMobileApp: boolean) => ({
  idleMs: parseTtlMs(
    isMobileApp ? env.MOBILE_REFRESH_IDLE_TTL : env.REFRESH_IDLE_TTL
  ),
  absoluteMs: parseTtlMs(
    isMobileApp ? env.MOBILE_REFRESH_ABSOLUTE_TTL : env.REFRESH_ABSOLUTE_TTL
  ),
});

function signSessionToken(
  session: {
    tenantId: string;
    userId: string;
    sessionId: string;
    isMobileApp: boolean;
  },
  absoluteExpiresAt: Date,
  nowMs: number
): string {
  const { tenantId, userId, sessionId, isMobileApp } = session;
  const remainingMs = absoluteExpiresAt.getTime() - nowMs;
  // An app's token is valid as long as the session can last; the session row
  // holds the shorter limit. Otherwise a token whose answer was lost could
  // expire before the app asks again.
  const lifetimeMs = isMobileApp
    ? remainingMs
    : Math.min(parseTtlMs(env.JWT_REFRESH_EXPIRY), remainingMs);
  return signRefreshToken(
    { sub: userId, tenantId, sessionId, ...(isMobileApp && { mobile: true }) },
    `${Math.max(1, Math.floor(lifetimeMs / 1000))}s`
  );
}

export interface IssueRefreshInput {
  client: PoolClient;
  tenantId: string;
  userId: string;
  sessionId: string;
  /** Signed in from a registered mobile app. */
  isMobileApp: boolean;
}

export function computeRefreshCookieMaxAge(
  idleExpiresAt: Date,
  absoluteExpiresAt: Date,
  nowMs: number = Date.now()
): number {
  const jwtCapMs = nowMs + parseTtlMs(env.JWT_REFRESH_EXPIRY);
  const effectiveEndMs = Math.min(
    idleExpiresAt.getTime(),
    absoluteExpiresAt.getTime(),
    jwtCapMs
  );
  return Math.max(1, Math.floor((effectiveEndMs - nowMs) / 1000));
}

export interface IssueRefreshOutput {
  refreshToken: string;
  cookieMaxAgeSeconds: number;
}

/**
 * Issue the initial refresh credential for a newly created session.
 * Unified P0-6 model (D1): always creates the family and first
 * refresh_token_history row regardless of delivery carrier.
 */
export async function issueInitialRefreshToken(
  input: IssueRefreshInput
): Promise<IssueRefreshOutput> {
  const { client, tenantId, sessionId } = input;
  const tenantDb = drizzle(client, { schema });

  const now = Date.now();
  const { idleMs, absoluteMs } = sessionLimits(input.isMobileApp);
  const idleExpiresAt = new Date(now + idleMs);
  const absoluteExpiresAt = new Date(now + absoluteMs);
  const refreshJwt = signSessionToken(input, absoluteExpiresAt, now);

  // Set expiry on the session row.
  await tenantDb
    .update(schema.sessions)
    .set({
      refreshIdleExpiresAt: idleExpiresAt,
      refreshAbsoluteExpiresAt: absoluteExpiresAt,
    })
    .where(
      and(
        eq(schema.sessions.id, sessionId),
        eq(schema.sessions.tenantId, tenantId)
      )
    );

  // Insert first history row.
  const tokenHash = hashToken(refreshJwt);
  await tenantDb.insert(schema.refreshTokenHistory).values({
    tenantId,
    sessionId,
    tokenHash,
  });

  return {
    refreshToken: refreshJwt,
    cookieMaxAgeSeconds: computeRefreshCookieMaxAge(
      idleExpiresAt,
      absoluteExpiresAt,
      now
    ),
  };
}

export interface RotateRefreshInput {
  client: PoolClient;
  tenantId: string;
  refreshToken: string;
  /** From the verified refresh token, never from the request. */
  isMobileApp: boolean;
}

export interface RotateRefreshOutput {
  accessTokenSub: string;
  sessionId: string;
  newRefreshToken: string;
  /** true when this was a grace-window replay — access token was freshly minted regardless */
  wasGraceReplay: boolean;
  cookieMaxAgeSeconds: number;
}

/**
 * Rotate the refresh token atomically.
 *
 * Implements the full state machine described in P0-6:
 *   1. Hash presented token; verify signature.
 *   2. Lock the session FOR UPDATE, then read the token's history row.
 *   3. Reject if session is invalid/revoked/expired.
 *   4a. Unconsumed token → rotate normally.
 *   4b. Consumed inside grace → return stored successor (idempotent replay).
 *   4c. Consumed outside grace, in an app that never got the answer → retire the
 *       successor nobody used and rotate again.
 *   4d. Consumed outside grace otherwise → revoke family and reject.
 *   5. Unknown/malformed → reject without revoking anything.
 */
export async function rotateRefreshToken(
  input: RotateRefreshInput
): Promise<RotateRefreshOutput> {
  const { client, tenantId, refreshToken, isMobileApp } = input;
  const tenantDb = drizzle(client, { schema });

  // 1. Hash the presented token.
  const presentedHash = hashToken(refreshToken);

  // 2. Find the session and lock it. A refresh can change several tokens of its
  //    session, so everything about them is read after this lock: that puts
  //    concurrent refreshes in a row, whichever token they present.
  const found = await client.query<{ id: string; session_id: string }>(
    `SELECT id, session_id
     FROM refresh_token_history
     WHERE tenant_id = $1
       AND token_hash = $2
     LIMIT 1`,
    [tenantId, presentedHash]
  );

  // 5. Unknown token (including legacy tokens without a history row) — reject silently.
  if (found.rows.length === 0) {
    throw new AuthenticationError(
      "Invalid refresh token",
      "REFRESH_TOKEN_INVALID"
    );
  }

  const { id: historyId, session_id: sessionId } = found.rows[0];

  const sessionRows = await client.query<{
    id: string;
    user_id: string;
    is_revoked: boolean;
    refresh_idle_expires_at: Date | null;
    refresh_absolute_expires_at: Date | null;
  }>(
    `SELECT id, user_id, is_revoked, refresh_idle_expires_at, refresh_absolute_expires_at
     FROM sessions
     WHERE id = $1
       AND tenant_id = $2
     LIMIT 1
     FOR UPDATE`,
    [sessionId, tenantId]
  );

  if (sessionRows.rows.length === 0) {
    throw new AuthenticationError("Session not found");
  }

  const session = sessionRows.rows[0];

  const historyRows = await client.query<{
    consumed_at: Date | null;
    successor_ciphertext: string | null;
    last_consumed_at: Date | null;
  }>(
    `SELECT consumed_at, successor_ciphertext,
            (SELECT max(consumed_at) FROM refresh_token_history
             WHERE session_id = $2) AS last_consumed_at
     FROM refresh_token_history
     WHERE id = $1`,
    [historyId, sessionId]
  );
  const historyRow = historyRows.rows[0];
  if (!historyRow) {
    throw new AuthenticationError(
      "Invalid refresh token",
      "REFRESH_TOKEN_INVALID"
    );
  }

  const lastConsumedMs = historyRow.last_consumed_at?.getTime() ?? 0;

  // 3a. Revoked session.
  if (session.is_revoked) {
    throw new AuthenticationError(
      "Session has been revoked",
      "REFRESH_TOKEN_INVALID"
    );
  }

  // 3b. NULL expiries — legacy session without family expiries.
  if (
    !session.refresh_idle_expires_at ||
    !session.refresh_absolute_expires_at
  ) {
    throw new AuthenticationError(
      "Invalid refresh token",
      "REFRESH_TOKEN_INVALID"
    );
  }

  const now = new Date();

  // 3c. Absolute expiry.
  if (now > new Date(session.refresh_absolute_expires_at)) {
    // Revoke the family and commit immediately so rollback won't undo revocation.
    await client.query(
      `UPDATE sessions SET is_revoked = true WHERE id = $1 AND tenant_id = $2`,
      [sessionId, tenantId]
    );
    await client.query("COMMIT");
    throw new AuthenticationError(
      "Refresh token family has expired",
      "REFRESH_TOKEN_INVALID"
    );
  }

  // 3d. Idle expiry.
  if (now > new Date(session.refresh_idle_expires_at)) {
    await client.query(
      `UPDATE sessions SET is_revoked = true WHERE id = $1 AND tenant_id = $2`,
      [sessionId, tenantId]
    );
    await client.query("COMMIT");
    throw new AuthenticationError(
      "Refresh token has expired due to inactivity",
      "REFRESH_TOKEN_INVALID"
    );
  }

  // 4b. Consumed token: check grace window.
  if (historyRow.consumed_at !== null) {
    const consumedAt = new Date(historyRow.consumed_at);
    const graceEndsAt = new Date(
      consumedAt.getTime() + env.REFRESH_GRACE_SECONDS * 1000
    );

    if (now <= graceEndsAt) {
      // Grace replay — return stored successor without rotating.
      if (!historyRow.successor_ciphertext) {
        // Should never happen in production; successor was already nulled = grace expired server-side.
        throw new AuthenticationError(
          "Grace window has passed",
          "REFRESH_TOKEN_INVALID"
        );
      }
      const successorToken = decryptSuccessor(historyRow.successor_ciphertext);
      return {
        accessTokenSub: session.user_id,
        sessionId,
        newRefreshToken: successorToken,
        wasGraceReplay: true,
        cookieMaxAgeSeconds: computeRefreshCookieMaxAge(
          new Date(session.refresh_idle_expires_at),
          new Date(session.refresh_absolute_expires_at),
          now.getTime()
        ),
      };
    }

    // 4d. Consumed OUTSIDE grace — revoke the whole family.
    if (!isMobileApp || consumedAt.getTime() < lastConsumedMs) {
      await client.query(
        `UPDATE sessions SET is_revoked = true WHERE id = $1 AND tenant_id = $2`,
        [sessionId, tenantId]
      );
      // A rotated-out token came back: likely stolen. Visible on the dashboard.
      await client.query(
        `INSERT INTO risk_logs (tenant_id, user_id, event_type, mfa_triggered)
         VALUES ($1, $2, 'refresh_token_reuse_detected', false)`,
        [tenantId, session.user_id]
      );
      await client.query("COMMIT");
      throw new AuthenticationError(
        "Refresh token replay detected outside grace window. Family revoked.",
        "REFRESH_TOKEN_INVALID"
      );
    }
    // 4c. Nobody used the successor: the app never got it, as when a phone
    // loses its connection. Rotate again below, which retires that successor.
  }

  // Lazily clean up expired successors on read for this session.
  await nullExpiredSuccessors(
    client,
    sessionId,
    env.REFRESH_GRACE_SECONDS
  ).catch(() => {});

  // 4a, 4c. Rotate.
  const userId = session.user_id;
  const newRefreshJwt = signSessionToken(
    { tenantId, userId, sessionId, isMobileApp },
    new Date(session.refresh_absolute_expires_at),
    now.getTime()
  );
  const newHash = hashToken(newRefreshJwt);

  // Encrypt successor for grace-window recovery.
  const successorCiphertext = encryptSuccessor(newRefreshJwt);

  const newIdleExpiresAt = new Date(
    Math.min(
      now.getTime() + sessionLimits(isMobileApp).idleMs,
      new Date(session.refresh_absolute_expires_at).getTime()
    )
  );

  // For 4c, the order of these times says which token was consumed last. It has
  // to hold for two refreshes in one millisecond, and when the clock is set back.
  const consumedAt = isMobileApp
    ? new Date(Math.max(now.getTime(), lastConsumedMs + 2))
    : now;

  // 4c. Retire the unused successor. If it does turn up after the grace window,
  // two parties hold this session and it ends. Its time is just before the
  // presented token's, so that one stays the last consumed and the app can lose
  // this answer as well.
  if (historyRow.consumed_at !== null) {
    await client.query(
      `UPDATE refresh_token_history
       SET consumed_at = $1, successor_ciphertext = $2
       WHERE session_id = $3 AND consumed_at IS NULL`,
      [new Date(consumedAt.getTime() - 1), successorCiphertext, sessionId]
    );
  }

  // Mark current token consumed + store successor ciphertext.
  await client.query(
    `UPDATE refresh_token_history
     SET consumed_at = $1, successor_ciphertext = $2
     WHERE id = $3`,
    [consumedAt, successorCiphertext, historyId]
  );

  // Insert new history row.
  await tenantDb.insert(schema.refreshTokenHistory).values({
    tenantId,
    sessionId,
    tokenHash: newHash,
  });

  // Advance idle expiry (never the absolute expiry).
  await client.query(
    `UPDATE sessions SET refresh_idle_expires_at = $1 WHERE id = $2 AND tenant_id = $3`,
    [newIdleExpiresAt, sessionId, tenantId]
  );

  return {
    accessTokenSub: userId,
    sessionId,
    newRefreshToken: newRefreshJwt,
    wasGraceReplay: false,
    cookieMaxAgeSeconds: computeRefreshCookieMaxAge(
      newIdleExpiresAt,
      new Date(session.refresh_absolute_expires_at),
      now.getTime()
    ),
  };
}

export type ConfirmTokenCheckResult =
  | { ok: true }
  | { ok: false; reason: "invalid_token" | "not_current" };

/**
 * Read-only check for POST /api/auth/transport-confirm (Section 7.3).
 * MUST NOT rotate, consume, or write anything to sessions or refresh_token_history.
 */
export async function verifyTransportConfirmToken(input: {
  client: PoolClient;
  tenantId: string;
  refreshToken: string;
}): Promise<ConfirmTokenCheckResult> {
  const { client, tenantId, refreshToken } = input;
  const presentedHash = hashToken(refreshToken);

  const rows = await client.query<{
    consumed_at: Date | null;
    is_revoked: boolean;
    refresh_idle_expires_at: Date | null;
    refresh_absolute_expires_at: Date | null;
  }>(
    `SELECT rth.consumed_at, s.is_revoked, s.refresh_idle_expires_at, s.refresh_absolute_expires_at
     FROM refresh_token_history rth
     JOIN sessions s ON s.id = rth.session_id AND s.tenant_id = rth.tenant_id
     WHERE rth.tenant_id = $1
       AND rth.token_hash = $2
     LIMIT 1`,
    [tenantId, presentedHash]
  );

  if (rows.rows.length === 0) {
    return { ok: false, reason: "invalid_token" };
  }

  const row = rows.rows[0];
  if (
    row.is_revoked ||
    !row.refresh_idle_expires_at ||
    !row.refresh_absolute_expires_at
  ) {
    return { ok: false, reason: "not_current" };
  }

  const now = new Date();
  if (
    now > new Date(row.refresh_absolute_expires_at) ||
    now > new Date(row.refresh_idle_expires_at)
  ) {
    return { ok: false, reason: "not_current" };
  }

  if (row.consumed_at === null) {
    return { ok: true };
  }

  const graceEndsAt = new Date(
    new Date(row.consumed_at).getTime() + env.REFRESH_GRACE_SECONDS * 1000
  );
  if (now <= graceEndsAt) {
    return { ok: true };
  }

  return { ok: false, reason: "not_current" };
}

/**
 * Lazily null out successorCiphertext for history rows whose grace window has
 * passed. Called on read during rotation (cleanup path).
 * This is best-effort; the actual cleanup job handles bulk nulling.
 */
export async function nullExpiredSuccessors(
  client: PoolClient,
  sessionId: string,
  graceSeconds: number
): Promise<void> {
  await client.query(
    `UPDATE refresh_token_history
     SET successor_ciphertext = NULL
     WHERE session_id = $1
       AND consumed_at IS NOT NULL
       AND consumed_at + ($2 || ' seconds')::interval < NOW()
       AND successor_ciphertext IS NOT NULL`,
    [sessionId, graceSeconds.toString()]
  );
}
