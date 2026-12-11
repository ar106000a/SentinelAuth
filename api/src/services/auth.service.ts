import { and, eq } from "drizzle-orm";
import { adminDb } from "../db";
import { tenants } from "../db/schema";
import {
  AuthenticationError,
  ForbiddenError,
  NotFoundError,
} from "../utils/error";
import { withTenant } from "../db/with-tenant";
import { PoolClient } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import * as schema from "../db/schema/index";
import { sha256, verifyPassword } from "../utils/crypto";
import {
  hashToken,
  signJwt,
  signRefreshToken,
  verifyRefreshToken,
} from "../utils/jwt";
import { env } from "../config/env";
import { randomBytes, randomUUID } from "crypto";
import { assembleFeatureVector, getRiskScore } from "./risk.service";
import { sendOtpEmail } from "./email.service";
import {
  clearVelocityFlag,
  isVelocityAnomalyFlagged,
  recordLoginAttempt,
} from "../lib/velocity-anomaly";
import { lookupIp } from "../lib/geoip";
import { computeGeoVelocity, isImpossibleTravel } from "../lib/geo-velocity";
import { checkAndRecordDeviceFingerprint } from "./device-fingerprint.service.js";
import {
  issueInitialRefreshToken,
  rotateRefreshToken,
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
  mfaRequired: boolean;
  sessionChallenge?: string;
  userId: string;
}

type MfaReason = "user_enrolled" | "risk_threshold" | "velocity_forced" | null;

function decideMfa(args: {
  mfaEnabled: boolean;
  riskScore: number;
  riskThreshold: number;
  velocityForced: boolean;
}): { required: boolean; reason: MfaReason } {
  if (args.velocityForced) return { required: true, reason: "velocity_forced" };
  if (args.riskScore >= args.riskThreshold)
    return { required: true, reason: "risk_threshold" };
  if (args.mfaEnabled) return { required: true, reason: "user_enrolled" };
  return { required: false, reason: null };
}

export async function loginUser(input: LoginInput): Promise<LoginOutput> {
  const { tenantId, email, password, ipAddress, userAgent, fingerprint, traceId } =
    input;

  let mfaRequired = false;
  let sessionChallengeOut: string | undefined;
  let accessToken: string | undefined;
  let refreshToken: string | undefined;
  let userId: string;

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

  await withTenant(tenantId, async (client: PoolClient) => {
    const tenantDb = drizzle(client, { schema });

    const [user] = await tenantDb
      .select()
      .from(schema.users)
      .where(
        and(eq(schema.users.email, email), eq(schema.users.tenantId, tenantId))
      )
      .limit(1);

    if (!user) {
      throw new AuthenticationError("Invalid Email or password.");
    }
    if (!user.isVerified) {
      throw new ForbiddenError(
        "Email not verified. Check your inbox for a verification code."
      );
    }
    const passwordValid = await verifyPassword(user.passwordHash, password);
    if (!passwordValid) {
      await logFailedLogin(tenantId, user.id, {
        ipAddress: ipAddress ?? null,
        userAgent: userAgent ?? null,
        mfaTriggered: false,
      });
      throw new AuthenticationError("Invalid email or password.");
    }

    // ── Resolve location EARLY — before feature vector and before update ──
    // currentLocation = where this login is coming FROM right now
    // user.lastLoginLat/Lng = where they logged in LAST TIME (still old values)
    const currentLocation = lookupIp(ipAddress ?? null);

    // Capture old location explicitly — Wednesday's velocity calc needs these
    const previousLat = user.lastLoginLat
      ? parseFloat(user.lastLoginLat)
      : null;
    const previousLng = user.lastLoginLng
      ? parseFloat(user.lastLoginLng)
      : null;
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

    // Device fingerprint check (today)
    const isNewDevice = await checkAndRecordDeviceFingerprint(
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

    const loginHour = new Date().getUTCHours();
    const featureVector = assembleFeatureVector({
      ipAddress: ipAddress ?? "",
      userAgent: userAgent ?? "",
      fingerprint: fingerprint ?? null,
      loginHour,
      hourFrequencyScore: computeHourFrequencyScore(
        user.loginHourProfile as number[] | null,
        loginHour
      ),
      geoLat: user.lastLoginLat ? parseFloat(user.lastLoginLat) : null,
      geoLng: user.lastLoginLng ? parseFloat(user.lastLoginLng) : null,
      geoVelocityKmh: geoVelocityKmh,
      isNewDevice,
      velocityAnomaly: hasVelocityAnomaly,
    });

    const failOpen = (tenant.settings?.failOpen as boolean) ?? true;
    const riskScore = await getRiskScore(featureVector, failOpen, traceId);
    const riskThreshold = (tenant.settings?.riskThreshold as number) ?? 0.7;

    const mfaDecision = decideMfa({
      mfaEnabled: user.mfaEnabled ?? false,
      riskScore: riskScore,
      riskThreshold: riskThreshold,
      velocityForced: hasVelocityAnomaly,
    });

    if (mfaDecision.required) {
      //Creating session challenge - random token not a jwt
      const sessionChallenge = randomBytes(32).toString("hex");
      const challengeHash = sha256(sessionChallenge);
      const expiresAt = new Date(Date.now() + 5 * 60 * 1000);

      await tenantDb.insert(schema.otpTokens).values({
        tenantId,
        userId: user.id,
        tokenHash: challengeHash,
        type: "mfa_challenge",
        expiresAt,
      });

      if (!user.mfaEnabled || !user.mfaSecret) {
        const rawOtp = Math.floor(100000 + Math.random() * 900000).toString();
        const otpHash = sha256(rawOtp);
        const otpExpiresAt = new Date(Date.now() + 10 * 60 * 1000);

        await tenantDb.insert(schema.otpTokens).values({
          tenantId,
          userId: user.id,
          tokenHash: otpHash,
          type: "mfa_fallback",
          expiresAt: otpExpiresAt,
        });

        await sendOtpEmail(user.email, rawOtp, "mfa_challenge");
      }

      await tenantDb.insert(schema.riskLogs).values({
        tenantId,
        userId: user.id,
        eventType: "mfa_triggered",
        riskScore,
        mfaTriggered: true,
        ipAddress: ipAddress ?? null,
        features: {
          ...featureVector,
          mfa_reason: mfaDecision.reason,
        } as unknown as Record<string, number>,
      });

      mfaRequired = true;
      sessionChallengeOut = sessionChallenge;
      userId = user.id;

      return;
    }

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

    refreshToken = await issueInitialRefreshToken({
      client,
      tenantId,
      userId: user.id,
      sessionId: session.id,
    });

    //Update Login Hour Profile
    const currentProfile =
      (user.loginHourProfile as number[] | null) ?? new Array(24).fill(0);
    currentProfile[loginHour] = (currentProfile[loginHour] ?? 0) + 1;

    userId = user.id;
    // console.log("Refresh token here in the response body: ", refreshToken);
    // Log successful login
    await tenantDb.insert(schema.riskLogs).values({
      tenantId,
      userId: user.id,
      eventType: "login_success",
      riskScore: null, // Phase 3 will populate this
      mfaTriggered: false, // Phase 3 will set this dynamically
      ipAddress: ipAddress ?? null,
      userAgent: null, // Phase 3 will wire this in
      fingerprint: null, // Phase 3 will wire this in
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
  });

  return {
    accessToken: accessToken,
    refreshToken: refreshToken,
    mfaRequired,
    sessionChallenge: sessionChallengeOut,
    userId: userId!,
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

export async function logoutUser(
  tenantId: string,
  userId: string,
  token: string,
  refreshToken?: string
): Promise<void> {
  const tokenHash = hashToken(token);

  await withTenant(tenantId, async (client: PoolClient) => {
    const tenantDb = drizzle(client, { schema });

    if (env.REQ_BODY_TOKENS && refreshToken) {
      // Body mode: revoke by refresh-token family (session), which allows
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

    // Cookie mode (or body mode without a refresh token): revoke by access token hash.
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
}

export async function refreshAccessToken(
  tenantId: string,
  refreshToken: string
): Promise<RefreshOutput> {
  const payload = verifyRefreshToken(refreshToken);
  if (payload.tenantId !== tenantId) {
    throw new AuthenticationError("Token tenant mismatch");
  }

  const [tenant] = await adminDb
    .select({ privateKeyEncrypted: tenants.privateKeyEncrypted })
    .from(tenants)
    .where(eq(tenants.id, tenantId))
    .limit(1);

  if (!tenant?.privateKeyEncrypted) {
    throw new AuthenticationError("Tenant configuration error");
  }

  let accessToken: string;
  let newRefreshToken: string;

  await withTenant(tenantId, async (client: PoolClient) => {
    if (env.REQ_BODY_TOKENS) {
      // ── Body mode: full rotation with history table ───────────────────────
      const rotated = await rotateRefreshToken({
        client,
        tenantId,
        refreshToken,
      });

      // Verify the user still exists.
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
        throw new AuthenticationError("User not found");
      }

      newRefreshToken = rotated.newRefreshToken;

      // In body mode, access-token validation does NOT use hash equality
      // (that would invalidate other tabs). We mint a fresh access token;
      // userAuth only checks session existence + revocation status.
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

      // Update the access-token hash + expiry on the session for cookie-mode
      // compatibility (body mode userAuth no longer checks the hash, but we
      // keep the field accurate for metrics/debugging).
      const newTokenHash = hashToken(accessToken);
      const newExpiresAt = new Date(
        Date.now() + parseExpiry(env.JWT_ACCESS_EXPIRY)
      );
      await client.query(
        `UPDATE sessions SET token_hash = $1, expires_at = $2 WHERE id = $3 AND tenant_id = $4`,
        [newTokenHash, newExpiresAt, rotated.sessionId, tenantId]
      );
    } else {
      // ── Cookie mode: existing behavior unchanged ──────────────────────────
      const tenantDb = drizzle(client, { schema });

      const [session] = await tenantDb
        .select()
        .from(schema.sessions)
        .where(
          and(
            eq(schema.sessions.tenantId, tenantId),
            eq(schema.sessions.userId, payload.sub),
            eq(schema.sessions.id, payload.sessionId)
          )
        )
        .limit(1);

      if (!session || session.isRevoked) {
        throw new AuthenticationError("Session is invalid or has been revoked");
      }

      const [user] = await tenantDb
        .select()
        .from(schema.users)
        .where(
          and(
            eq(schema.users.id, payload.sub),
            eq(schema.users.tenantId, tenantId)
          )
        )
        .limit(1);

      if (!user) {
        throw new AuthenticationError("User not found");
      }

      newRefreshToken = signRefreshToken({
        sub: user.id,
        tenantId,
        sessionId: session.id,
      });

      accessToken = signJwt(
        {
          sub: user.id,
          tenantId: user.tenantId,
          email: user.email,
          isVerified: user.isVerified,
          sessionId: session.id,
        },
        tenant.privateKeyEncrypted
      );

      const newTokenHash = hashToken(accessToken);
      const newExpiresAt = new Date(
        Date.now() + parseExpiry(env.JWT_ACCESS_EXPIRY)
      );

      await tenantDb
        .update(schema.sessions)
        .set({
          tokenHash: newTokenHash,
          expiresAt: newExpiresAt,
        })
        .where(
          and(
            eq(schema.sessions.id, session.id),
            eq(schema.sessions.tenantId, tenantId)
          )
        );
    }
  });

  return { accessToken: accessToken!, refreshToken: newRefreshToken! };
}

export interface LogFailedLoginOptions {
  ipAddress?: string | null;
  userAgent?: string | null;
  mfaTriggered?: boolean;
}

export async function logFailedLogin(
  tenantId: string,
  userId?: string,
  options: LogFailedLoginOptions = {}
): Promise<void> {
  const { ipAddress = null, userAgent = null, mfaTriggered = false } = options;
  await adminDb.insert(schema.riskLogs).values({
    tenantId,
    userId: userId ?? null,
    eventType: "login_failed",
    riskScore: null,
    mfaTriggered,
    ipAddress,
    userAgent,
  });
}
function computeHourFrequencyScore(
  profile: number[] | null,
  currentHour: number
): number {
  // Cold start — no login history yet
  if (!profile || profile.length !== 24) return 0.5;

  const total = profile.reduce((sum, count) => sum + count, 0);
  if (total === 0) return 0.5;

  // Frequency of logins at this hour as a fraction of all logins
  return profile[currentHour] / total;
}
