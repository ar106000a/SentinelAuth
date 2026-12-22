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
  timingSafeCompare,
  MAX_ATTEMPTS,
} from "../lib/otp-attempts";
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
    const isValid = await verifyTotpCode(user.mfaSecret, code);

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
  await withTenant(tenantId, async (client: PoolClient) => {
    const tenantDb = drizzle(client, { schema });

    const [user] = await tenantDb
      .select({
        passwordHash: users.passwordHash,
        mfaEnabled: users.mfaEnabled,
        mfaSecret: users.mfaSecret,
      })
      .from(users)
      .where(and(eq(users.id, userId), eq(users.tenantId, tenantId)))
      .limit(1);

    if (!user) {
      throw new NotFoundError("User");
    }
    if (!user.mfaEnabled || !user.mfaSecret) {
      throw new ValidationError("MFA is not enabled.");
    }
    // Accounts created through Google have no password; for them the
    // authenticator code below (plus the signed-in session) is the proof.
    if (user.passwordHash) {
      const passwordValid = password
        ? await verifyPassword(user.passwordHash, password)
        : false;
      if (!passwordValid) {
        throw new AuthenticationError("Invalid Password!");
      }
    }

    const isValid = await verifyTotpCode(user.mfaSecret, code);

    if (!isValid) {
      throw new AuthenticationError("Invalid authentication code!");
    }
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
 * works. RFC 6238 (section 5.2) recommends allowing no more than one step.
 */
export async function verifyTotpCode(
  encryptedSecret: string,
  code: string
): Promise<boolean> {
  const { valid } = await verify({
    token: code,
    secret: decryptMfaSecret(encryptedSecret),
    epochTolerance: TOTP_STEP_SECONDS,
  });
  return valid;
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

  let accessToken!: string;
  let refreshToken!: string;
  let cookieMaxAgeSeconds!: number;
  let userId!: string;

  await withTenant(tenantId, async (client: PoolClient) => {
    const tenantDb = drizzle(client, { schema });

    const challengeHash = sha256(sessionChallenge);

    const [token] = await tenantDb
      .select()
      .from(otpTokens)
      .where(
        and(
          eq(otpTokens.tenantId, tenantId),
          eq(otpTokens.type, "mfa_challenge"),
          eq(otpTokens.tokenHash, challengeHash),
          isNull(otpTokens.usedAt),
          sql`expires_at > NOW()`
        )
      )
      .orderBy(sql`created_at DESC`)
      .limit(1);

    if (!token) {
      throw new AuthenticationError("Invalid or expired session challenge!");
    }

    const attempts = await chargeAttempt(token.id);
    if (attempts === null) {
      throw new AuthenticationError("Invalid or expired session challenge!");
    }

    const [user] = await tenantDb
      .select()
      .from(users)
      .where(eq(users.id, token.userId!))
      .limit(1);

    if (!user) {
      throw new AuthenticationError("User not found");
    }

    let isValid = false;
    let fallbackTokenId: string | null = null;

    if (user.mfaEnabled && user.mfaSecret) {
      isValid = await verifyTotpCode(user.mfaSecret, code);
    } else {
      // Check email OTP fallback
      const codeHash = sha256(code);
      const [fallbackToken] = await tenantDb
        .select()
        .from(otpTokens)
        .where(
          and(
            eq(otpTokens.tenantId, tenantId),
            eq(otpTokens.userId, user.id),
            eq(otpTokens.type, "mfa_fallback"),
            isNull(otpTokens.usedAt),
            sql`expires_at > NOW()`
          )
        )
        .orderBy(sql`created_at DESC`)
        .limit(1);

      if (fallbackToken) {
        isValid = timingSafeCompare(codeHash, fallbackToken.tokenHash);
        if (isValid) {
          fallbackTokenId = fallbackToken.id;
        }
      }
    }
    if (!isValid) {
      await schema.adminDb.insert(riskLogs).values({
        tenantId,
        userId: user.id,
        eventType: "mfa_failed",
        mfaTriggered: true,
        ipAddress: ipAddress ?? null,
        userAgent: userAgent ?? null,
        fingerprint: fingerprint ?? null,
      });

      if (attempts >= MAX_ATTEMPTS) {
        await revokeToken(token.id);
        throw new ValidationError(
          "Submitted wrong code too many times. Request a new one."
        );
      }

      throw new AuthenticationError("Invalid authentication code.");
    }

    const consumed = await consumeToken(token.id);
    if (!consumed) {
      throw new AuthenticationError("Invalid or expired session challenge!");
    }
    if (fallbackTokenId) {
      await consumeToken(fallbackTokenId);
    }

    const currentLocation = lookupIp(ipAddress ?? null);

    const currentProfile =
      (user.loginHourProfile as number[] | null) ?? new Array(24).fill(0);
    const loginHour = new Date().getUTCHours();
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
          sql`${riskLogs.features}->>'challenge_id' = ${token.id}`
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
    accessToken = signJwt(
      {
        sub: user.id,
        tenantId,
        email: user.email,
        isVerified: user.isVerified,
        sessionId,
      },
      tenant.privateKeyEncrypted
    );

    const tokenHash = hashToken(accessToken);
    const expiresAt = new Date(
      Date.now() + parseExpiryMs(env.JWT_ACCESS_EXPIRY)
    );
    const [session] = await tenantDb
      .insert(sessions)
      .values({
        id: sessionId,
        tenantId,
        userId: user.id,
        tokenHash,
        isRevoked: false,
        expiresAt,
      })
      .returning({ id: sessions.id });

    const issued = await issueInitialRefreshToken({
      client,
      tenantId,
      userId: user.id,
      sessionId: session.id,
    });
    refreshToken = issued.refreshToken;
    cookieMaxAgeSeconds = issued.cookieMaxAgeSeconds;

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

    userId = user.id;
  });

  await recordActiveUser(tenantId, userId);

  return { accessToken, refreshToken, cookieMaxAgeSeconds, userId };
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
