import * as schema from "../db/index";
import { PoolClient } from "pg";
import { withTenant } from "../db/with-tenant";
import { drizzle } from "drizzle-orm/node-postgres";
import { otpTokens, riskLogs, sessions, tenants, users } from "../db/schema";
import { and, eq, gte, isNull, sql } from "drizzle-orm";
import {
  chargeAttempt,
  revokeToken,
  consumeToken,
  MAX_ATTEMPTS,
} from "../lib/otp-attempts";
import { limitWrongAnswers } from "../lib/account-limits";
import { redis } from "../lib/redis";
import { generateSecret, generateURI, verify } from "otplib";
import QRCode from "qrcode";
import {
  AuthenticationError,
  NotFoundError,
  ValidationError,
} from "../utils/error";
import {
  decryptMfaSecret,
  encryptMfaSecret,
  hashOtp,
  sha256,
  verifyPassword,
} from "../utils/crypto";
import { randomUUID } from "crypto";
import { hashToken, signJwt } from "../utils/jwt";
import { env } from "../config/env";
import { lookupIp } from "../lib/geoip";
import { checkAndRecordDeviceFingerprint } from "./device-fingerprint.service";
import { issueInitialRefreshToken } from "./refresh-issuance.service";
import { recordActiveUser } from "./metering.service";
export interface MfaSetupOutput {
  secret: string;
  qrCodeDataUri: string;
}

export async function setupMfa(
  userId: string,
  tenantId: string,
  tenantName: string,
  userEmail: string
): Promise<MfaSetupOutput> {
  await withTenant(tenantId, async (client: PoolClient) => {
    const tenantDb = drizzle(client, { schema });

    //get user
    const [user] = await tenantDb
      .select({ mfaEnabled: users.mfaEnabled })
      .from(users)
      .where(and(eq(users.id, userId), eq(users.tenantId, tenantId)))
      .limit(1);

    if (!user) {
      throw new NotFoundError("User");
    }
    if (user.mfaEnabled) {
      throw new ValidationError("MFA is already Enabled!");
    }
  });

  const secret = generateSecret();
  const otpPathUri = generateURI({
    label: userEmail,
    issuer: tenantName || "SentinelAuth",
    secret: secret,
  });

  const qrCodeDataUri = await QRCode.toDataURL(otpPathUri);

  await withTenant(tenantId, async (client: PoolClient) => {
    const tenantDb = drizzle(client, { schema });
    await tenantDb
      .update(users)
      .set({ mfaSecret: encryptMfaSecret(secret) })
      .where(and(eq(users.id, userId), eq(users.tenantId, tenantId)));
  });

  return { secret, qrCodeDataUri };
}
/** Whether the user has two-factor authentication turned on. */
export async function getMfaStatus(
  tenantId: string,
  userId: string
): Promise<{ mfaEnabled: boolean; hasPassword: boolean }> {
  return withTenant(tenantId, async (client: PoolClient) => {
    const tenantDb = drizzle(client, { schema });
    const [user] = await tenantDb
      .select({
        mfaEnabled: users.mfaEnabled,
        passwordHash: users.passwordHash,
      })
      .from(users)
      .where(and(eq(users.id, userId), eq(users.tenantId, tenantId)))
      .limit(1);
    if (!user) {
      throw new NotFoundError("User");
    }
    // hasPassword: accounts created through Google have none, so the UI
    // doesn't ask for one (e.g. when turning MFA off).
    return {
      mfaEnabled: user.mfaEnabled,
      hasPassword: Boolean(user.passwordHash),
    };
  });
}

export async function enableMfa(
  tenantId: string,
  userId: string,
  code: string
): Promise<void> {
  await withTenant(tenantId, async (client: PoolClient) => {
    const tenantDb = drizzle(client, { schema });

    const [user] = await tenantDb
      .select({
        mfaSecret: users.mfaSecret,
        mfaEnabled: users.mfaEnabled,
      })
      .from(users)
      .where(and(eq(users.id, userId), eq(users.tenantId, tenantId)))
      .limit(1);

    if (!user) {
      throw new NotFoundError("User");
    }
    if (user.mfaEnabled) {
      throw new ValidationError("MFA already enabled!");
    }
    if (!user.mfaSecret) {
      throw new ValidationError(
        "MFA has not been initiated. Call /mfa/setup first."
      );
    }
    const isValid = await verifyTotpCode(userId, user.mfaSecret, code);

    if (!isValid) {
      throw new AuthenticationError("Invalid authentication code");
    }
    await tenantDb
      .update(users)
      .set({ mfaEnabled: true, updatedAt: new Date() })
      .where(and(eq(users.id, userId), eq(users.tenantId, tenantId)));

    await tenantDb.insert(riskLogs).values({
      tenantId,
      userId,
      eventType: "mfa_enabled",
      mfaTriggered: false,
    });
  });
}
export interface DisableMfaInput {
  tenantId: string;
  userId: string;
  /** Required when the account has a password. */
  password?: string;
  code: string;
}
export async function disableMfa(input: DisableMfaInput): Promise<void> {
  const { tenantId, userId, password, code } = input;
  const user = await withTenant(tenantId, async (client: PoolClient) => {
    const [found] = await drizzle(client, { schema })
      .select({
        passwordHash: users.passwordHash,
        mfaEnabled: users.mfaEnabled,
        mfaSecret: users.mfaSecret,
      })
      .from(users)
      .where(and(eq(users.id, userId), eq(users.tenantId, tenantId)))
      .limit(1);
    return found;
  });

  if (!user) {
    throw new NotFoundError("User");
  }
  const { passwordHash, mfaEnabled, mfaSecret } = user;
  if (!mfaEnabled || !mfaSecret) {
    throw new ValidationError("MFA is not enabled.");
  }

  // Limited: a stolen access token gets this far, and must not be a way to
  // find out the password.
  await limitWrongAnswers({ tenantId, userId }, async () => {
    // Accounts created through Google have no password; for them the
    // authenticator code below (plus the signed-in session) is the proof.
    if (
      passwordHash &&
      !(password && (await verifyPassword(passwordHash, password)))
    ) {
      throw new AuthenticationError("Invalid Password!");
    }
    if (!(await verifyTotpCode(userId, mfaSecret, code))) {
      throw new AuthenticationError("Invalid authentication code!");
    }
  });

  await withTenant(tenantId, async (client: PoolClient) => {
    const tenantDb = drizzle(client, { schema });
    await tenantDb
      .update(users)
      .set({
        mfaEnabled: false,
        mfaSecret: null,
        updatedAt: new Date(),
      })
      .where(and(eq(users.id, userId), eq(users.tenantId, tenantId)));

    await tenantDb.insert(riskLogs).values({
      tenantId,
      userId,
      mfaTriggered: false,
      eventType: "mfa_disabled",
    });
  });
}

/** An authenticator code changes every 30 seconds. */
const TOTP_STEP_SECONDS = 30;

/**
 * Accepts the current code and the ones just before and after it, so a code
 * typed as it changes, or from a phone whose clock is a little off, still
 * works. RFC 6238 (section 5.2) recommends allowing no more than one step, and
 * requires that each code works once: someone who sees a code being typed must
 * not be able to use it as well.
 */
export async function verifyTotpCode(
  userId: string,
  encryptedSecret: string,
  code: string
): Promise<boolean> {
  const result = await verify({
    token: code,
    secret: decryptMfaSecret(encryptedSecret),
    epochTolerance: TOTP_STEP_SECONDS,
  });
  if (!result.valid || !("timeStep" in result)) return false;

  // Remembered for longer than the 90 seconds a code can be accepted for.
  const firstUse = await redis.set(
    `totp-used:${userId}:${result.timeStep}`,
    "1",
    "EX",
    4 * TOTP_STEP_SECONDS,
    "NX"
  );
  if (firstUse === null) {
    throw new AuthenticationError(
      "This code was already used. Wait until your app shows the next one.",
      "MFA_CODE_USED"
    );
  }
  return true;
}

/** Whether this is the code emailed for this sign-in. Returns its id. */
async function findEmailedCode(
  tenantId: string,
  userId: string,
  challengeId: string,
  code: string
): Promise<string | null> {
  return withTenant(tenantId, async (client: PoolClient) => {
    const [found] = await drizzle(client, { schema })
      .select({ id: otpTokens.id })
      .from(otpTokens)
      .where(
        and(
          eq(otpTokens.tenantId, tenantId),
          eq(otpTokens.userId, userId),
          eq(otpTokens.type, "mfa_fallback"),
          eq(otpTokens.tokenHash, hashOtp(code, challengeId)),
          isNull(otpTokens.usedAt),
          sql`expires_at > NOW()`
        )
      )
      .limit(1);
    return found?.id ?? null;
  });
}

export interface MfaVerifyInput {
  tenantId: string;
  sessionChallenge: string;
  code: string;
  ipAddress?: string;
  userAgent?: string | null;
  fingerprint?: string | null;
}

export interface MfaVerifyOutput {
  accessToken: string;
  refreshToken: string;
  cookieMaxAgeSeconds: number;
  userId: string;
}

export async function verifyMfaChallenge(
  input: MfaVerifyInput
): Promise<MfaVerifyOutput> {
  const {
    tenantId,
    sessionChallenge,
    code,
    ipAddress,
    userAgent,
    fingerprint,
  } = input;

  const [tenant] = await schema.adminDb
    .select({ privateKeyEncrypted: tenants.privateKeyEncrypted })
    .from(tenants)
    .where(eq(tenants.id, tenantId))
    .limit(1);

  if (!tenant?.privateKeyEncrypted) {
    throw new AuthenticationError("Tenant configuration error.");
  }
  const { privateKeyEncrypted } = tenant;

  const invalidChallenge = () =>
    new AuthenticationError("Invalid or expired session challenge!");

  const found = await withTenant(tenantId, async (client: PoolClient) => {
    const [row] = await drizzle(client, { schema })
      .select({
        challengeId: otpTokens.id,
        userId: users.id,
        mfaEnabled: users.mfaEnabled,
        mfaSecret: users.mfaSecret,
      })
      .from(otpTokens)
      .innerJoin(users, eq(users.id, otpTokens.userId))
      .where(
        and(
          eq(otpTokens.tenantId, tenantId),
          eq(otpTokens.type, "mfa_challenge"),
          eq(otpTokens.tokenHash, sha256(sessionChallenge)),
          isNull(otpTokens.usedAt),
          sql`expires_at > NOW()`
        )
      )
      .limit(1);
    return row;
  });
  if (!found) throw invalidChallenge();
  const { challengeId, userId, mfaEnabled, mfaSecret } = found;

  const attempts = await chargeAttempt(challengeId);
  if (attempts === null) throw invalidChallenge();

  const emailedCodeId = await limitWrongAnswers(
    { tenantId, userId },
    async () => {
      const usesApp = mfaEnabled && mfaSecret;
      const emailed = usesApp
        ? null
        : await findEmailedCode(tenantId, userId, challengeId, code);
      const isValid = usesApp
        ? await verifyTotpCode(userId, mfaSecret, code)
        : emailed !== null;
      if (isValid) return emailed;

      await schema.adminDb.insert(riskLogs).values({
        tenantId,
        userId,
        eventType: "mfa_failed",
        mfaTriggered: true,
        ipAddress: ipAddress ?? null,
        userAgent: userAgent ?? null,
        fingerprint: fingerprint ?? null,
      });

      if (attempts >= MAX_ATTEMPTS) {
        await revokeToken(challengeId);
        throw new AuthenticationError(
          "Submitted wrong code too many times. Request a new one."
        );
      }
      throw new AuthenticationError("Invalid authentication code.");
    }
  );

  const currentLocation = lookupIp(ipAddress ?? null);
  const loginHour = new Date().getUTCHours();

  const issued = await withTenant(tenantId, async (client: PoolClient) => {
    const tenantDb = drizzle(client, { schema });

    // Locked before the challenge is used up. A password reset cancels open
    // challenges: it has either done so by now, or waits for this sign-in and
    // then ends the session made below.
    const [user] = await tenantDb
      .select()
      .from(users)
      .where(eq(users.id, userId))
      .limit(1)
      .for("no key update");
    if (!user) throw invalidChallenge();
    if (!(await consumeToken(challengeId, tenantDb))) throw invalidChallenge();
    if (emailedCodeId) await consumeToken(emailedCodeId, tenantDb);

    const currentProfile =
      (user.loginHourProfile as number[] | null) ?? new Array(24).fill(0);
    currentProfile[loginHour] = (currentProfile[loginHour] ?? 0) + 1;

    // The sign-in this code was for. Matched by challenge, because someone
    // else may have asked for a code on the same account since.
    const [challengeLog] = await tenantDb
      .select({ riskScore: riskLogs.riskScore, features: riskLogs.features })
      .from(riskLogs)
      .where(
        and(
          eq(riskLogs.userId, user.id),
          eq(riskLogs.eventType, "mfa_triggered"),
          gte(riskLogs.createdAt, new Date(Date.now() - 30 * 60 * 1000)),
          sql`${riskLogs.features}->>'challenge_id' = ${challengeId}`
        )
      )
      .limit(1);
    const signInFeatures = challengeLog?.features as
      | Record<string, unknown>
      | null
      | undefined;

    // The browser is known from now on. It comes from the sign-in: the SDK
    // doesn't send the fingerprint again with the code.
    await checkAndRecordDeviceFingerprint(
      client,
      tenantId,
      user.id,
      (signInFeatures?.fingerprint as string | null | undefined) ??
        fingerprint ??
        null
    );
    //Issuing tokens
    const sessionId = randomUUID();
    const accessToken = signJwt(
      {
        sub: user.id,
        tenantId,
        email: user.email,
        isVerified: user.isVerified,
        sessionId,
      },
      privateKeyEncrypted
    );

    await tenantDb.insert(sessions).values({
      id: sessionId,
      tenantId,
      userId: user.id,
      tokenHash: hashToken(accessToken),
      isRevoked: false,
      expiresAt: new Date(Date.now() + parseExpiryMs(env.JWT_ACCESS_EXPIRY)),
    });

    const { refreshToken, cookieMaxAgeSeconds } =
      await issueInitialRefreshToken({
        client,
        tenantId,
        userId: user.id,
        sessionId,
      });

    await tenantDb
      .update(users)
      .set({
        lastLoginAt: new Date(),
        lastLoginIp: ipAddress ?? null,
        lastLoginLat: currentLocation ? currentLocation.lat.toString() : null,
        lastLoginLng: currentLocation ? currentLocation.lng.toString() : null,
        loginHourProfile: currentProfile,
        updatedAt: new Date(),
      })
      .where(eq(users.id, user.id));

    // Carry the risk assessment that triggered this challenge onto the
    // completed sign-in, so MFA logins show their score like any other.
    const requestMeta = {
      tenantId,
      userId: user.id,
      mfaTriggered: true,
      riskScore: challengeLog?.riskScore ?? null,
      ipAddress: ipAddress ?? null,
      userAgent: userAgent ?? null,
      fingerprint: fingerprint ?? null,
      geoLat: currentLocation ? currentLocation.lat.toString() : null,
      geoLng: currentLocation ? currentLocation.lng.toString() : null,
    };
    await tenantDb
      .insert(riskLogs)
      .values({ ...requestMeta, eventType: "mfa_success" });
    await tenantDb.insert(riskLogs).values({
      ...requestMeta,
      eventType: "login_success",
      features: {
        ...(signInFeatures ?? {}),
        completed_via: "mfa",
      } as unknown as Record<string, number>,
    });

    return { accessToken, refreshToken, cookieMaxAgeSeconds };
  });

  await recordActiveUser(tenantId, userId);

  return { ...issued, userId };
}
// Helper — duplicated from auth.service.ts for now
function parseExpiryMs(expiry: string): number {
  const unit = expiry.slice(-1);
  const value = parseInt(expiry.slice(0, -1));
  switch (unit) {
    case "m":
      return value * 60 * 1000;
    case "h":
      return value * 60 * 60 * 1000;
    case "d":
      return value * 24 * 60 * 60 * 1000;
    default:
      return 15 * 60 * 1000;
  }
}
