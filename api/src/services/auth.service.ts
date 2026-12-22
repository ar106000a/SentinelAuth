import { and, count, eq, gte, sql } from "drizzle-orm";
import { adminDb } from "../db";
import { tenants } from "../db/schema";
import { AuthenticationError, NotFoundError } from "../utils/error";
import { withTenant } from "../db/with-tenant";
import { PoolClient } from "pg";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import * as schema from "../db/schema/index";
import {
  burnPasswordCheck,
  generateOtp,
  sha256,
  verifyPassword,
} from "../utils/crypto";
import { hashToken, signJwt, verifyRefreshToken } from "../utils/jwt";
import { env } from "../config/env";
import { randomBytes, randomUUID } from "crypto";
import {
  assembleFeatureVector,
  getRiskScore,
  type RiskScoreOutcome,
} from "./risk.service";
import { sendOtpEmail } from "./email.service";
import { recordActiveUser, sendCounted } from "./metering.service";
import { emailNotVerified } from "./signup-code.service";
import { resendSignupCode } from "./user.service";
import {
  clearVelocityFlag,
  isVelocityAnomalyFlagged,
  recordLoginAttempt,
} from "../lib/velocity-anomaly";
import { lookupIp } from "../lib/geoip";
import { computeHourFamiliarity } from "../lib/hour-familiarity";
import { computeGeoVelocity, isImpossibleTravel } from "../lib/geo-velocity";
import {
  checkAndRecordDeviceFingerprint,
  isUnseenDevice,
} from "./device-fingerprint.service.js";
import {
  issueInitialRefreshToken,
  rotateRefreshToken,
  verifyTransportConfirmToken,
  type ConfirmTokenCheckResult,
} from "./refresh-issuance.service";

export interface LoginInput {
  tenantId: string;
  email: string;
  password: string;
  ipAddress?: string | null;
  fingerprint?: string | null;
  userAgent?: string | null;
  traceId?: string;
}
export interface LoginOutput {
  accessToken?: string;
  refreshToken?: string;
  cookieMaxAgeSeconds?: number;
  mfaRequired: boolean;
  sessionChallenge?: string;
  /** How the MFA code reaches the user: an authenticator app, or an emailed one-time code. */
  mfaMethod?: "totp" | "email";
  userId: string;
}

type MfaReason =
  | "user_enrolled"
  | "risk_threshold"
  | "velocity_forced"
  | "wrong_passwords_new_device"
  | null;

/** Wrong passwords in the last hour that make a new browser need a code. */
const WRONG_PASSWORDS_BEFORE_CODE = 4;

function decideMfa(args: {
  mfaEnabled: boolean;
  riskScore: number;
  riskThreshold: number;
  velocityForced: boolean;
  /** Never used by this account before, or sent no fingerprint to tell. */
  unrecognizedDevice: boolean;
  /** On this account, in the last hour. */
  wrongPasswords: number;
}): { required: boolean; reason: MfaReason } {
  if (args.velocityForced) return { required: true, reason: "velocity_forced" };
  // Looks like someone who guessed the password. The model scores this below
  // the default limit when the hour and place are usual for the account, so it
  // doesn't depend on the score, the tenant's limit or the engine being up.
  if (
    args.unrecognizedDevice &&
    args.wrongPasswords >= WRONG_PASSWORDS_BEFORE_CODE
  )
    return { required: true, reason: "wrong_passwords_new_device" };
  if (args.riskScore >= args.riskThreshold)
    return { required: true, reason: "risk_threshold" };
  if (args.mfaEnabled) return { required: true, reason: "user_enrolled" };
  return { required: false, reason: null };
}

export async function loginUser(input: LoginInput): Promise<LoginOutput> {
  const {
    tenantId,
    email,
    password,
    ipAddress,
    userAgent,
    fingerprint,
    traceId,
  } = input;

  let output: LoginOutput;

  //checking if the tenant exists or not
  const [tenant] = await adminDb
    .select({
      privateKeyEncrypted: tenants.privateKeyEncrypted,
      settings: tenants.settings,
    })
    .from(tenants)
    .where(eq(tenants.id, tenantId))
    .limit(1);

  if (!tenant || !tenant.privateKeyEncrypted) {
    throw new NotFoundError("Tenant");
  }

  const unverified = await withTenant(tenantId, async (client: PoolClient) => {
    const tenantDb = drizzle(client, { schema });

    const [user] = await tenantDb
      .select()
      .from(schema.users)
      .where(
        and(eq(schema.users.email, email), eq(schema.users.tenantId, tenantId))
      )
      .limit(1);

    if (!user) {
      // Same work as a wrong password, so timing can't reveal accounts.
      await burnPasswordCheck(password);
      await logFailedLogin(tenantId, undefined, {
        ipAddress: ipAddress ?? null,
        userAgent: userAgent ?? null,
        fingerprint: fingerprint ?? null,
        reason: "unknown_email",
      });
      throw new AuthenticationError("Invalid Email or password.");
    }
    // Nobody owns the account until its email is confirmed, so any password
    // leads to the code; the one entered with the code is kept.
    if (!user.isVerified) {
      await logFailedLogin(tenantId, user.id, {
        ipAddress: ipAddress ?? null,
        userAgent: userAgent ?? null,
        fingerprint: fingerprint ?? null,
        reason: "email_not_verified",
      });
      return user;
    }
    // Accounts created through Google have no password: same work and the
    // same answer as a wrong one.
    const passwordValid = user.passwordHash
      ? await verifyPassword(user.passwordHash, password)
      : (await burnPasswordCheck(password), false);
    if (!passwordValid) {
      await logFailedLogin(tenantId, user.id, {
        ipAddress: ipAddress ?? null,
        userAgent: userAgent ?? null,
        fingerprint: fingerprint ?? null,
        reason: "wrong_password",
      });
      throw new AuthenticationError("Invalid email or password.");
    }
    output = await completeLogin({
      client,
      tenantDb,
      tenantId,
      tenant,
      user,
      ipAddress: ipAddress ?? null,
      userAgent: userAgent ?? null,
      fingerprint: fingerprint ?? null,
      traceId,
      authMethod: "password",
    });
    return null;
  });

  if (unverified) {
    throw emailNotVerified(await resendSignupCode(unverified, password));
  }
  return output!;
}

export type AuthMethod = "password" | "google";

export interface CompleteLoginInput {
  client: PoolClient;
  tenantDb: NodePgDatabase<typeof schema>;
  tenantId: string;
  tenant: { privateKeyEncrypted: string | null; settings: unknown };
  user: schema.User;
  ipAddress: string | null;
  userAgent: string | null;
  fingerprint: string | null;
  traceId?: string;
  authMethod: AuthMethod;
}

/**
 * Everything after the user has proved who they are (password, or Google):
 * risk scoring, the MFA decision, and issuing the session. Runs inside the
 * caller's withTenant transaction.
 */
export async function completeLogin(
  input: CompleteLoginInput
): Promise<LoginOutput> {
  const {
    client,
    tenantDb,
    tenantId,
    user,
    ipAddress,
    userAgent,
    fingerprint,
    traceId,
    authMethod,
  } = input;
  const tenant = input.tenant as {
    privateKeyEncrypted: string;
    settings: Record<string, unknown> | null;
  };
  // Recorded on Google logins so the audit log can show the method; password
  // logins stay as they always were.
  const methodFeature =
    authMethod === "password" ? {} : { auth_method: authMethod };

  // ── Resolve location EARLY — before feature vector and before update ──
  // currentLocation = where this login is coming FROM right now
  // user.lastLoginLat/Lng = where they logged in LAST TIME (still old values)
  const currentLocation = lookupIp(ipAddress ?? null);

  // Capture old location explicitly — Wednesday's velocity calc needs these
  const previousLat = user.lastLoginLat ? parseFloat(user.lastLoginLat) : null;
  const previousLng = user.lastLoginLng ? parseFloat(user.lastLoginLng) : null;
  const previousLoginAt = user.lastLoginAt;

  const geoVelocityKmh = computeGeoVelocity(
    previousLat,
    previousLng,
    previousLoginAt,
    currentLocation?.lat ?? null,
    currentLocation?.lng ?? null
  );
  const impossibleTravel = isImpossibleTravel(geoVelocityKmh);

  if (impossibleTravel) {
    await adminDb.insert(schema.riskLogs).values({
      tenantId,
      userId: user.id,
      eventType: "impossible_travel_detected",
      mfaTriggered: false,
      ipAddress: ipAddress ?? null,
      features: {
        geo_velocity_kmh: geoVelocityKmh,
        previous_lat: previousLat,
        previous_lng: previousLng,
        current_lat: currentLocation?.lat ?? null,
        current_lng: currentLocation?.lng ?? null,
      } as unknown as Record<string, number>,
    });
  }

  // Saved as known only once the sign-in is complete: below when no code is
  // needed, otherwise in verifyMfaChallenge.
  const isNewDevice = await isUnseenDevice(
    client,
    tenantId,
    user.id,
    fingerprint ?? null
  );

  // 6. Record login attempt for velocity anomaly detection
  //    and check if anomaly flag is already set for this user
  const [velocityAnomaly, existingFlag] = await Promise.all([
    recordLoginAttempt(tenantId, user.id, ipAddress ?? null),
    isVelocityAnomalyFlagged(tenantId, user.id),
  ]);
  const hasVelocityAnomaly = velocityAnomaly || existingFlag;

  if (hasVelocityAnomaly && !velocityAnomaly) {
    // Flag was already set from a previous window — log it
    await tenantDb.insert(schema.riskLogs).values({
      tenantId,
      userId: user.id,
      eventType: "velocity_anomaly_detected",
      mfaTriggered: false,
      ipAddress: ipAddress ?? null,
    });
  }

  if (velocityAnomaly) {
    // Just triggered — log the detection event
    await tenantDb.insert(schema.riskLogs).values({
      tenantId,
      userId: user.id,
      eventType: "velocity_anomaly_detected",
      mfaTriggered: false,
      ipAddress: ipAddress ?? null,
    });
  }

  // Failed passwords on this account in the last hour (brute force /
  // spraying that just succeeded). Counted before this attempt is logged.
  // wrongPasswords leaves out sign-ins refused because the email wasn't
  // confirmed yet; the model keeps getting the count it always got.
  const [{ failedRecent, wrongPasswords }] = await tenantDb
    .select({
      failedRecent: count(),
      wrongPasswords: sql<number>`count(*) filter (where ${schema.riskLogs.features}->>'reason' = 'wrong_password')::int`,
    })
    .from(schema.riskLogs)
    .where(
      and(
        eq(schema.riskLogs.userId, user.id),
        eq(schema.riskLogs.eventType, "login_failed"),
        gte(schema.riskLogs.createdAt, new Date(Date.now() - 60 * 60 * 1000))
      )
    );

  // Where this login comes from, stored in the audit log's own columns.
  const geoColumns = {
    geoLat: currentLocation ? currentLocation.lat.toString() : null,
    geoLng: currentLocation ? currentLocation.lng.toString() : null,
  };

  const now = new Date();
  const loginHour = now.getUTCHours();
  const featureVector = assembleFeatureVector({
    ipAddress: ipAddress ?? "",
    userAgent: userAgent ?? "",
    fingerprint: fingerprint ?? null,
    loginHour,
    hourFrequencyScore: computeHourFamiliarity(
      user.loginHourProfile as number[] | null,
      loginHour
    ),
    // Where this login comes from (the model uses it as "GeoIP resolved").
    geoLat: currentLocation?.lat ?? null,
    geoLng: currentLocation?.lng ?? null,
    geoVelocityKmh: geoVelocityKmh,
    isNewDevice,
    velocityAnomaly: hasVelocityAnomaly,
    recentFailedAttempts: Number(failedRecent),
    daysSinceLastLogin: previousLoginAt
      ? Math.max(
          0,
          (now.getTime() - new Date(previousLoginAt).getTime()) / 86_400_000
        )
      : null,
  });

  const failOpen = (tenant.settings?.failOpen as boolean) ?? true;
  // Recorded with every scored event so the dashboard can tell a real
  // model score from the fallback used while the AI engine is down.
  let scoreOutcome: RiskScoreOutcome = {
    source: "model",
    modelVersion: null,
  };
  const riskScore = await getRiskScore(
    featureVector,
    failOpen,
    traceId,
    (o) => {
      scoreOutcome = o;
    }
  );
  const scoreMeta = {
    score_source: scoreOutcome.source,
    model_version: scoreOutcome.modelVersion,
  };
  const riskThreshold = (tenant.settings?.riskThreshold as number) ?? 0.7;

  const mfaDecision = decideMfa({
    mfaEnabled: user.mfaEnabled ?? false,
    riskScore: riskScore,
    riskThreshold: riskThreshold,
    velocityForced: hasVelocityAnomaly,
    unrecognizedDevice: isNewDevice || !fingerprint,
    wrongPasswords,
  });

  if (mfaDecision.required) {
    //Creating session challenge - random token not a jwt
    const sessionChallenge = randomBytes(32).toString("hex");
    const challengeHash = sha256(sessionChallenge);
    const expiresAt = new Date(Date.now() + 5 * 60 * 1000);

    const [challenge] = await tenantDb
      .insert(schema.otpTokens)
      .values({
        tenantId,
        userId: user.id,
        tokenHash: challengeHash,
        type: "mfa_challenge",
        expiresAt,
      })
      .returning({ id: schema.otpTokens.id });

    if (!user.mfaEnabled || !user.mfaSecret) {
      const { rawOtp, otpHash } = generateOtp();
      const otpExpiresAt = new Date(Date.now() + 10 * 60 * 1000);

      await tenantDb.insert(schema.otpTokens).values({
        tenantId,
        userId: user.id,
        tokenHash: otpHash,
        type: "mfa_fallback",
        expiresAt: otpExpiresAt,
      });

      await sendCounted(tenantId, "existing", () =>
        sendOtpEmail(user.email, rawOtp, "mfa_challenge")
      );
    }

    await tenantDb.insert(schema.riskLogs).values({
      tenantId,
      userId: user.id,
      eventType: "mfa_triggered",
      riskScore,
      mfaTriggered: true,
      ipAddress: ipAddress ?? null,
      userAgent: userAgent ?? null,
      fingerprint: fingerprint ?? null,
      ...geoColumns,
      features: {
        ...featureVector,
        ...scoreMeta,
        mfa_reason: mfaDecision.reason,
        // Lets verifyMfaChallenge find the sign-in its code was for.
        challenge_id: challenge.id,
        risk_threshold: riskThreshold,
        ...methodFeature,
      } as unknown as Record<string, number>,
    });

    return {
      mfaRequired: true,
      sessionChallenge,
      mfaMethod: user.mfaEnabled && user.mfaSecret ? "totp" : "email",
      userId: user.id,
    };
  }

  const sessionId = randomUUID();
  const accessToken = signJwt(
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
  const expiresAt = new Date(Date.now() + parseExpiry(env.JWT_ACCESS_EXPIRY));

  const [session] = await tenantDb
    .insert(schema.sessions)
    .values({
      id: sessionId,
      tenantId,
      userId: user.id,
      tokenHash,
      isRevoked: false,
      expiresAt,
    })
    .returning({ id: schema.sessions.id });

  const issued = await issueInitialRefreshToken({
    client,
    tenantId,
    userId: user.id,
    sessionId: session.id,
  });

  await checkAndRecordDeviceFingerprint(client, tenantId, user.id, fingerprint);

  //Update Login Hour Profile
  const currentProfile =
    (user.loginHourProfile as number[] | null) ?? new Array(24).fill(0);
  currentProfile[loginHour] = (currentProfile[loginHour] ?? 0) + 1;

  // console.log("Refresh token here in the response body: ", refreshToken);
  // Log successful login
  await tenantDb.insert(schema.riskLogs).values({
    tenantId,
    userId: user.id,
    eventType: "login_success",
    riskScore, // was null
    mfaTriggered: false,
    ipAddress: ipAddress ?? null,
    userAgent: userAgent ?? null, // was null
    fingerprint: fingerprint ?? null, // was null
    ...geoColumns,
    features: {
      ...featureVector,
      ...scoreMeta,
      risk_threshold: riskThreshold,
      ...methodFeature,
    } as unknown as Record<string, unknown>,
  });

  await tenantDb
    .update(schema.users)
    .set({
      lastLoginAt: new Date(),
      lastLoginIp: ipAddress ?? null,
      lastLoginLat: currentLocation ? currentLocation.lat.toString() : null,
      lastLoginLng: currentLocation ? currentLocation.lng.toString() : null,
      loginHourProfile: currentProfile,
      updatedAt: new Date(),
    })
    .where(eq(schema.users.id, user.id));

  await clearVelocityFlag(tenantId, user.id);
  await recordActiveUser(tenantId, user.id);

  return {
    accessToken,
    refreshToken: issued.refreshToken,
    cookieMaxAgeSeconds: issued.cookieMaxAgeSeconds,
    mfaRequired: false,
    userId: user.id,
  };
}

function parseExpiry(expiry: string): number {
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
      return 15 * 60 * 1000; // default 15 min
  }
}

export interface LogoutRequestMeta {
  ipAddress?: string | null;
  userAgent?: string | null;
}

export async function logoutUser(
  tenantId: string,
  userId: string,
  token: string,
  refreshToken?: string,
  meta: LogoutRequestMeta = {}
): Promise<void> {
  const tokenHash = hashToken(token);

  await withTenant(tenantId, async (client: PoolClient) => {
    const tenantDb = drizzle(client, { schema });

    await tenantDb.insert(schema.riskLogs).values({
      tenantId,
      userId,
      eventType: "logout",
      mfaTriggered: false,
      ipAddress: meta.ipAddress ?? null,
      userAgent: meta.userAgent ?? null,
    });

    if (refreshToken) {
      // Revoke by refresh-token family (session), which allows
      // logout even after the access token has expired.
      const refreshHash = hashToken(refreshToken);
      const historyRows = await client.query<{ session_id: string }>(
        `SELECT session_id FROM refresh_token_history WHERE tenant_id = $1 AND token_hash = $2 LIMIT 1`,
        [tenantId, refreshHash]
      );
      if (historyRows.rows.length > 0) {
        const sessionId = historyRows.rows[0].session_id;
        await client.query(
          `UPDATE sessions SET is_revoked = true WHERE id = $1 AND tenant_id = $2 AND user_id = $3`,
          [sessionId, tenantId, userId]
        );
        return;
      }
      // Fall through to access-token-based revocation if refresh not found.
    }

    // Access-token fallback: revoke by access token hash.
    await tenantDb
      .update(schema.sessions)
      .set({ isRevoked: true })
      .where(
        and(
          eq(schema.sessions.tokenHash, tokenHash),
          eq(schema.sessions.tenantId, tenantId),
          eq(schema.sessions.userId, userId)
        )
      );
  });
}
export interface RefreshOutput {
  accessToken: string;
  refreshToken: string;
  cookieMaxAgeSeconds: number;
}

export async function refreshAccessToken(
  tenantId: string,
  refreshToken: string
): Promise<RefreshOutput> {
  let payload: ReturnType<typeof verifyRefreshToken>;
  try {
    payload = verifyRefreshToken(refreshToken);
  } catch {
    throw new AuthenticationError(
      "Invalid or expired refresh token",
      "REFRESH_TOKEN_INVALID"
    );
  }
  if (payload.tenantId !== tenantId) {
    throw new AuthenticationError(
      "Token tenant mismatch",
      "REFRESH_TOKEN_INVALID"
    );
  }

  const [tenant] = await adminDb
    .select({ privateKeyEncrypted: tenants.privateKeyEncrypted })
    .from(tenants)
    .where(eq(tenants.id, tenantId))
    .limit(1);

  if (!tenant?.privateKeyEncrypted) {
    throw new AuthenticationError("Tenant configuration error");
  }

  let accessToken!: string;
  let newRefreshToken!: string;
  let cookieMaxAgeSeconds!: number;

  await withTenant(tenantId, async (client: PoolClient) => {
    const rotated = await rotateRefreshToken({
      client,
      tenantId,
      refreshToken,
    });

    const tenantDb = drizzle(client, { schema });
    const [user] = await tenantDb
      .select()
      .from(schema.users)
      .where(
        and(
          eq(schema.users.id, rotated.accessTokenSub),
          eq(schema.users.tenantId, tenantId)
        )
      )
      .limit(1);

    if (!user) {
      throw new AuthenticationError("User not found", "REFRESH_TOKEN_INVALID");
    }

    newRefreshToken = rotated.newRefreshToken;
    cookieMaxAgeSeconds = rotated.cookieMaxAgeSeconds;

    accessToken = signJwt(
      {
        sub: user.id,
        tenantId: user.tenantId,
        email: user.email,
        isVerified: user.isVerified,
        sessionId: rotated.sessionId,
      },
      tenant.privateKeyEncrypted
    );

    const newTokenHash = hashToken(accessToken);
    const newExpiresAt = new Date(
      Date.now() + parseExpiry(env.JWT_ACCESS_EXPIRY)
    );
    await client.query(
      `UPDATE sessions SET token_hash = $1, expires_at = $2 WHERE id = $3 AND tenant_id = $4`,
      [newTokenHash, newExpiresAt, rotated.sessionId, tenantId]
    );
  });

  return {
    accessToken,
    refreshToken: newRefreshToken,
    cookieMaxAgeSeconds,
  };
}

/**
 * Read-only verification for POST /api/auth/transport-confirm (Section 7.3).
 */
export async function confirmRefreshToken(
  tenantId: string,
  refreshToken: string
): Promise<ConfirmTokenCheckResult> {
  let payload: ReturnType<typeof verifyRefreshToken>;
  try {
    payload = verifyRefreshToken(refreshToken);
  } catch {
    return { ok: false, reason: "invalid_token" };
  }
  if (payload.tenantId !== tenantId) {
    return { ok: false, reason: "invalid_token" };
  }

  return withTenant(tenantId, async (client: PoolClient) =>
    verifyTransportConfirmToken({ client, tenantId, refreshToken })
  );
}

export interface LogFailedLoginOptions {
  ipAddress?: string | null;
  userAgent?: string | null;
  fingerprint?: string | null;
  mfaTriggered?: boolean;
  reason?: "unknown_email" | "email_not_verified" | "wrong_password";
}

export async function logFailedLogin(
  tenantId: string,
  userId?: string,
  options: LogFailedLoginOptions = {}
): Promise<void> {
  const {
    ipAddress = null,
    userAgent = null,
    fingerprint = null,
    mfaTriggered = false,
    reason,
  } = options;
  await adminDb.insert(schema.riskLogs).values({
    tenantId,
    userId: userId ?? null,
    eventType: "login_failed",
    riskScore: null,
    mfaTriggered,
    ipAddress,
    userAgent,
    fingerprint,
    features: reason
      ? ({ reason } as unknown as Record<string, unknown>)
      : null,
  });
}
