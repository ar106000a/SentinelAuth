import { accountBlocked, accountFrozen } from "./account";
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
import { lookupIp, onlySameCountryKnown } from "../lib/geoip";
import { computeHourFamiliarity } from "../lib/hour-familiarity";
import { computeGeoVelocity, isImpossibleTravel } from "../lib/geo-velocity";
import { takeSignInCode } from "../lib/account-limits";
import { SIGN_IN_CODE_MS } from "../lib/otp-attempts";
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
import { emitEvent } from "./webhook-events.service";

export interface LoginInput {
  tenantId: string;
  email: string;
  password: string;
  ipAddress?: string | null;
  fingerprint?: string | null;
  userAgent?: string | null;
  traceId?: string;
  isMobileApp: boolean;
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

/** What customers' webhooks call them. */
const CHALLENGE_REASONS = {
  user_enrolled: "two_factor",
  risk_threshold: "risk",
  velocity_forced: "too_many_sign_ins",
  wrong_passwords_new_device: "new_device_after_wrong_passwords",
} as const;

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
  const { tenantId, email, password, traceId } = input;
  const request = {
    ipAddress: input.ipAddress ?? null,
    userAgent: input.userAgent ?? null,
    fingerprint: input.fingerprint ?? null,
  };
  // The one answer to an unknown address and to a wrong password, so that it
  // doesn't tell who has an account.
  const wrongLogin = () =>
    new AuthenticationError("Invalid email or password.");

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

  const user = await withTenant(tenantId, async (client: PoolClient) => {
    const [found] = await drizzle(client, { schema })
      .select()
      .from(schema.users)
      .where(
        and(eq(schema.users.email, email), eq(schema.users.tenantId, tenantId))
      )
      .limit(1);
    return found;
  });

  if (!user) {
    // Same work as a wrong password, so timing can't reveal accounts.
    await burnPasswordCheck(password);
    await logFailedLogin(tenantId, undefined, {
      ...request,
      reason: "unknown_email",
    });
    throw wrongLogin();
  }
  // Nobody owns the account until its email is confirmed, so any password
  // leads to the code; the one entered with the code is kept.
  if (!user.isVerified) {
    await logFailedLogin(tenantId, user.id, {
      ...request,
      reason: "email_not_verified",
    });
    throw emailNotVerified(await resendSignupCode(user, password));
  }
  // Accounts created through Google have no password: same work and the
  // same answer as a wrong one.
  const passwordValid = user.passwordHash
    ? await verifyPassword(user.passwordHash, password)
    : (await burnPasswordCheck(password), false);
  if (!passwordValid) {
    await logFailedLogin(tenantId, user.id, {
      ...request,
      reason: "wrong_password",
    });
    throw wrongLogin();
  }

  return completeLogin({
    tenantId,
    tenant,
    user,
    ...request,
    traceId,
    isMobileApp: input.isMobileApp,
    authMethod: "password",
  });
}

export type AuthMethod = "password" | "google";

export interface CompleteLoginInput {
  tenantId: string;
  tenant: { privateKeyEncrypted: string | null; settings: unknown };
  user: schema.User;
  ipAddress: string | null;
  userAgent: string | null;
  fingerprint: string | null;
  traceId?: string;
  isMobileApp: boolean;
  authMethod: AuthMethod;
}

/**
 * Locks the user until the end of the transaction and returns them as they
 * are now. Checking the password and the risk takes a moment: if the password
 * was reset or two-factor turned on meanwhile, the sign-in is refused. A reset
 * that comes later waits for the lock, and then ends the new session too.
 */
async function lockUnchangedUser(
  tenantDb: NodePgDatabase<typeof schema>,
  user: schema.User
): Promise<schema.User> {
  const [current] = await tenantDb
    .select()
    .from(schema.users)
    .where(eq(schema.users.id, user.id))
    .limit(1)
    .for("no key update");
  if (
    !current ||
    current.passwordHash !== user.passwordHash ||
    current.mfaEnabled !== user.mfaEnabled ||
    current.mfaSecret !== user.mfaSecret ||
    current.frozenAt !== null ||
    current.blockedAt !== null
  ) {
    throw new AuthenticationError(
      "Your account changed while you were signing in. Please try again."
    );
  }
  return current;
}

/**
 * Everything after the user has proved who they are (password, or Google):
 * risk scoring, the MFA decision, and issuing the session.
 *
 * Never call it inside withTenant(): it waits for the risk engine and the
 * email provider, and a connection held meanwhile is one that other people's
 * sign-ins have to do without.
 */
export async function completeLogin(
  input: CompleteLoginInput
): Promise<LoginOutput> {
  const {
    tenantId,
    user,
    ipAddress,
    userAgent,
    fingerprint,
    traceId,
    authMethod,
  } = input;
  if (user.blockedAt) throw accountBlocked();
  if (user.frozenAt) throw accountFrozen({ userId: user.id });
  const tenant = input.tenant as {
    privateKeyEncrypted: string;
    settings: Record<string, unknown> | null;
  };
  // Recorded on Google logins so the audit log can show the method; password
  // logins stay as they always were.
  const methodFeature =
    authMethod === "password" ? {} : { auth_method: authMethod };

  // Where this login comes from, and where the last one came from.
  const currentLocation = lookupIp(ipAddress);
  const previousLat = user.lastLoginLat ? parseFloat(user.lastLoginLat) : null;
  const previousLng = user.lastLoginLng ? parseFloat(user.lastLoginLng) : null;
  const previousLoginAt = user.lastLoginAt;

  const geoVelocityKmh = onlySameCountryKnown(user.lastLoginIp, ipAddress)
    ? 0
    : computeGeoVelocity(
        previousLat,
        previousLng,
        previousLoginAt,
        currentLocation?.lat ?? null,
        currentLocation?.lng ?? null
      );
  const impossibleTravel = isImpossibleTravel(geoVelocityKmh);

  // Record the attempt for velocity anomaly detection, and check whether an
  // earlier one already flagged this user.
  const [velocityAnomaly, existingFlag] = await Promise.all([
    recordLoginAttempt(tenantId, user.id, ipAddress),
    isVelocityAnomalyFlagged(tenantId, user.id),
  ]);
  const hasVelocityAnomaly = velocityAnomaly || existingFlag;

  const { isNewDevice, failedRecent, wrongPasswords } = await withTenant(
    tenantId,
    async (client: PoolClient) => {
      const tenantDb = drizzle(client, { schema });
      if (impossibleTravel) {
        await tenantDb.insert(schema.riskLogs).values({
          tenantId,
          userId: user.id,
          eventType: "impossible_travel_detected",
          mfaTriggered: false,
          ipAddress,
          features: {
            geo_velocity_kmh: geoVelocityKmh,
            previous_lat: previousLat,
            previous_lng: previousLng,
            current_lat: currentLocation?.lat ?? null,
            current_lng: currentLocation?.lng ?? null,
          } as unknown as Record<string, number>,
        });
      }
      if (hasVelocityAnomaly) {
        await tenantDb.insert(schema.riskLogs).values({
          tenantId,
          userId: user.id,
          eventType: "velocity_anomaly_detected",
          mfaTriggered: false,
          ipAddress,
        });
      }

      // Failed passwords on this account in the last hour (brute force /
      // spraying that just succeeded). Counted before this attempt is logged.
      // wrongPasswords leaves out sign-ins refused because the email wasn't
      // confirmed yet; the model keeps getting the count it always got.
      const [failures] = await tenantDb
        .select({
          failedRecent: count(),
          wrongPasswords: sql<number>`count(*) filter (where ${schema.riskLogs.features}->>'reason' = 'wrong_password')::int`,
        })
        .from(schema.riskLogs)
        .where(
          and(
            eq(schema.riskLogs.userId, user.id),
            eq(schema.riskLogs.eventType, "login_failed"),
            gte(
              schema.riskLogs.createdAt,
              new Date(Date.now() - 60 * 60 * 1000)
            )
          )
        );
      return {
        ...failures,
        // Saved as known only once the sign-in is complete: below when no code
        // is needed, otherwise in verifyMfaChallenge.
        isNewDevice: await isUnseenDevice(
          client,
          tenantId,
          user.id,
          fingerprint
        ),
      };
    }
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
    fingerprint,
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
  // Without the engine the score is only a stand-in, which an app must not take
  // for a real one.
  const realScore = scoreOutcome.source === "model" ? riskScore : null;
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
    const emailed = !user.mfaEnabled || !user.mfaSecret;
    if (emailed) await takeSignInCode({ tenantId, userId: user.id });

    //Creating session challenge - random token not a jwt
    const sessionChallenge = randomBytes(32).toString("hex");
    const challengeId = randomUUID();
    // Bound to its challenge: a code finishes only the sign-in it was sent for.
    const { rawOtp, otpHash } = generateOtp(challengeId);

    await withTenant(tenantId, async (client: PoolClient) => {
      const tenantDb = drizzle(client, { schema });
      await lockUnchangedUser(tenantDb, user);
      await tenantDb.insert(schema.otpTokens).values({
        id: challengeId,
        tenantId,
        userId: user.id,
        tokenHash: sha256(sessionChallenge),
        type: "mfa_challenge",
        expiresAt: new Date(
          Date.now() + (emailed ? SIGN_IN_CODE_MS : 5 * 60 * 1000)
        ),
      });
      if (emailed) {
        await tenantDb.insert(schema.otpTokens).values({
          tenantId,
          userId: user.id,
          tokenHash: otpHash,
          type: "mfa_fallback",
          expiresAt: new Date(Date.now() + SIGN_IN_CODE_MS),
        });
      }
      await tenantDb.insert(schema.riskLogs).values({
        tenantId,
        userId: user.id,
        eventType: "mfa_triggered",
        riskScore,
        mfaTriggered: true,
        ipAddress,
        userAgent,
        fingerprint,
        ...geoColumns,
        features: {
          ...featureVector,
          ...scoreMeta,
          mfa_reason: mfaDecision.reason,
          // Lets verifyMfaChallenge find the sign-in its code was for.
          challenge_id: challengeId,
          risk_threshold: riskThreshold,
          ...methodFeature,
        } as unknown as Record<string, number>,
      });
      await emitEvent(
        tenantDb,
        { tenantId, userId: user.id },
        "sign_in.challenged",
        {
          riskScore: realScore,
          reason: CHALLENGE_REASONS[mfaDecision.reason!],
          ipAddress: ipAddress ?? null,
          userAgent: userAgent ?? null,
        }
      );
    });

    if (emailed) {
      await sendCounted(tenantId, "existing", (appName) =>
        sendOtpEmail(user.email, rawOtp, "mfa_challenge", appName)
      );
    }

    return {
      mfaRequired: true,
      sessionChallenge,
      mfaMethod: emailed ? "email" : "totp",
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

  const issued = await withTenant(tenantId, async (client: PoolClient) => {
    const tenantDb = drizzle(client, { schema });
    const current = await lockUnchangedUser(tenantDb, user);

    await tenantDb.insert(schema.sessions).values({
      id: sessionId,
      tenantId,
      userId: user.id,
      tokenHash: hashToken(accessToken),
      isRevoked: false,
      expiresAt: new Date(Date.now() + parseExpiry(env.JWT_ACCESS_EXPIRY)),
      userAgent,
      ipAddress,
      lastUsedAt: new Date(),
    });
    const refresh = await issueInitialRefreshToken({
      client,
      tenantId,
      userId: user.id,
      sessionId,
      isMobileApp: input.isMobileApp,
    });
    await checkAndRecordDeviceFingerprint(
      client,
      tenantId,
      user.id,
      fingerprint
    );

    // Log successful login
    await tenantDb.insert(schema.riskLogs).values({
      tenantId,
      userId: user.id,
      eventType: "login_success",
      riskScore,
      mfaTriggered: false,
      ipAddress,
      userAgent,
      fingerprint,
      ...geoColumns,
      features: {
        ...featureVector,
        ...scoreMeta,
        risk_threshold: riskThreshold,
        ...methodFeature,
      } as unknown as Record<string, unknown>,
    });
    await emitEvent(
      tenantDb,
      { tenantId, userId: user.id },
      "sign_in.succeeded",
      {
        riskScore: realScore,
        codeAsked: false,
        ipAddress: ipAddress ?? null,
        userAgent: userAgent ?? null,
      }
    );

    //Update Login Hour Profile
    const hourProfile =
      (current.loginHourProfile as number[] | null) ?? new Array(24).fill(0);
    hourProfile[loginHour] = (hourProfile[loginHour] ?? 0) + 1;
    await tenantDb
      .update(schema.users)
      .set({
        lastLoginAt: new Date(),
        lastLoginIp: ipAddress,
        lastLoginLat: geoColumns.geoLat,
        lastLoginLng: geoColumns.geoLng,
        loginHourProfile: hourProfile,
        updatedAt: new Date(),
      })
      .where(eq(schema.users.id, user.id));
    return refresh;
  });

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
      isMobileApp: payload.mobile === true,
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

    await tenantDb
      .update(schema.sessions)
      .set({
        tokenHash: hashToken(accessToken),
        expiresAt: new Date(Date.now() + parseExpiry(env.JWT_ACCESS_EXPIRY)),
        lastUsedAt: new Date(),
      })
      .where(
        and(
          eq(schema.sessions.id, rotated.sessionId),
          eq(schema.sessions.tenantId, tenantId)
        )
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
