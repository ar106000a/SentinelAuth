import * as schema from "../db/index";
import { PoolClient } from "pg";
import { withTenant } from "../db/with-tenant";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import {
  otpTokens,
  riskLogs,
  sessions,
  tenants,
  users,
  type User,
} from "../db/schema";
import { and, eq, gte, isNull, sql } from "drizzle-orm";
import { withAnotherCode } from "../lib/account-limits";
import { consumeToken, SIGN_IN_CODE_MS } from "../lib/otp-attempts";
import { RECOVERY_CODE_COUNT } from "../lib/recovery-codes";
import { AuthenticationError, ValidationError } from "../utils/error";
import { generateOtp, hashOtp, sha256 } from "../utils/crypto";
import { randomUUID } from "crypto";
import { hashToken, signJwt } from "../utils/jwt";
import { env } from "../config/env";
import { lookupIp } from "../lib/geoip";
import {
  accountBlocked,
  accountFrozen,
  logEvent,
  type Visitor,
} from "./account";
import { checkAndRecordDeviceFingerprint } from "./device-fingerprint.service";
import { issueInitialRefreshToken } from "./refresh-issuance.service";
import { sendOtpEmail } from "./email.service";
import { recordActiveUser, sendCounted } from "./metering.service";
import {
  checkSecondStep,
  confirmRecovery,
  findRecovery,
  invalidChallenge,
  notifyOwner,
  replacePhone,
  spendRecoveryCode,
  startRecovery,
  type NewPhone,
  type OpenSignIn,
  type SecondStep,
} from "./two-factor.service";
import { emitEvent } from "./webhook-events.service";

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

/** Where a second step comes from. */
export interface SignInMeta extends Visitor {
  fingerprint?: string | null;
  isMobileApp: boolean;
}

export interface MfaVerifyOutput {
  accessToken: string;
  refreshToken: string;
  cookieMaxAgeSeconds: number;
  userId: string;
  /** After signing in with a recovery code, or replacing the phone. */
  recoveryCodesLeft?: number;
}

/** The sign-in behind a challenge, if it is still open. */
async function findSignIn(
  tenantId: string,
  sessionChallenge: string
): Promise<OpenSignIn & { userId: string; email: string }> {
  const [found] = await withTenant(tenantId, (client: PoolClient) =>
    drizzle(client, { schema })
      .select({
        challengeId: otpTokens.id,
        userId: users.id,
        email: users.email,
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
      .limit(1)
  );
  if (!found) throw invalidChallenge();
  return { ...found, account: { tenantId, userId: found.userId } };
}

/**
 * Emails another code for a sign-in that waits for one, and keeps the sign-in
 * open for as long as that code works. The tries stay the same: five in all.
 */
export async function resendSignInCode(
  tenantId: string,
  sessionChallenge: string
): Promise<void> {
  const signIn = await findSignIn(tenantId, sessionChallenge);
  const { account, challengeId, userId, email } = signIn;
  if (signIn.mfaEnabled && signIn.mfaSecret) {
    throw new ValidationError("Enter the code from your authenticator app.");
  }

  await withAnotherCode(account, challengeId, async () => {
    const { rawOtp, otpHash } = generateOtp(challengeId);
    // Sent before it is stored. Otherwise someone could pile up valid codes
    // while sending fails, and guess one of them.
    await sendCounted(tenantId, "existing", (appName) =>
      sendOtpEmail(email, rawOtp, "mfa_challenge", appName)
    );
    const expiresAt = new Date(Date.now() + SIGN_IN_CODE_MS);
    await withTenant(tenantId, async (client: PoolClient) => {
      const tenantDb = drizzle(client, { schema });
      const open = await tenantDb
        .update(otpTokens)
        .set({ expiresAt })
        .where(
          and(
            eq(otpTokens.id, challengeId),
            isNull(otpTokens.usedAt),
            sql`expires_at > NOW()`
          )
        )
        .returning({ id: otpTokens.id });
      if (open.length === 0) throw invalidChallenge();
      await tenantDb.insert(otpTokens).values({
        tenantId,
        userId,
        tokenHash: otpHash,
        type: "mfa_fallback",
        expiresAt,
      });
    });
  });
}

const checkAnswer = (
  signIn: OpenSignIn & { userId: string },
  answer: SecondStep,
  meta: SignInMeta
) => {
  const { tenantId } = signIn.account;
  const { userId, challengeId } = signIn;
  return checkSecondStep(
    signIn,
    answer,
    async () => {
      await schema.adminDb.insert(riskLogs).values({
        tenantId,
        userId,
        eventType: "mfa_failed",
        mfaTriggered: true,
        ipAddress: meta.ipAddress ?? null,
        userAgent: meta.userAgent ?? null,
        fingerprint: meta.fingerprint ?? null,
        features:
          answer.recoveryCode === undefined ? null : { recovery_code: true },
      });
    },
    (code) => findEmailedCode(tenantId, userId, challengeId, code)
  );
};

export interface MfaVerifyInput extends SignInMeta, SecondStep {
  tenantId: string;
  sessionChallenge: string;
}

export async function verifyMfaChallenge(
  input: MfaVerifyInput
): Promise<MfaVerifyOutput> {
  const { tenantId, sessionChallenge, code, recoveryCode, ...meta } = input;
  const signIn = await findSignIn(tenantId, sessionChallenge);
  const { account, challengeId, userId } = signIn;
  const { recoveryCodeId, emailedCodeId } = await checkAnswer(
    signIn,
    { code, recoveryCode },
    meta
  );

  let recoveryCodesLeft: number | undefined;
  const issued = await completeSignIn(
    { tenantId, userId, challengeId },
    meta,
    recoveryCodeId ? "recovery_code" : "mfa",
    async (db, user) => {
      // The phone was replaced, or two-factor changed, since the code was
      // checked: it was for something that doesn't count any more.
      if (
        user.mfaEnabled !== signIn.mfaEnabled ||
        user.mfaSecret !== signIn.mfaSecret
      ) {
        throw invalidChallenge();
      }
      if (!(await consumeToken(challengeId, db))) throw invalidChallenge();
      if (emailedCodeId) await consumeToken(emailedCodeId, db);
      if (recoveryCodeId) {
        const left = await spendRecoveryCode(db, account, recoveryCodeId);
        if (left === null) throw invalidChallenge();
        recoveryCodesLeft = left;
        await logEvent(db, account, "mfa_recovery_code_used", meta, { left });
      }
    }
  );
  if (recoveryCodesLeft === undefined) return issued;

  notifyOwner(
    account,
    { kind: "recovery_code_used", codesLeft: recoveryCodesLeft },
    meta
  );
  return { ...issued, recoveryCodesLeft };
}

/** A lost phone, step 1: a recovery code gets the new phone's QR code. */
export async function startPhoneReplacement(
  input: SignInMeta & {
    tenantId: string;
    sessionChallenge: string;
    recoveryCode: string;
  }
): Promise<NewPhone> {
  const { tenantId, sessionChallenge, recoveryCode, ...meta } = input;
  const signIn = await findSignIn(tenantId, sessionChallenge);
  const { recoveryCodeId } = await checkAnswer(signIn, { recoveryCode }, meta);
  return startRecovery(signIn, recoveryCodeId!, meta);
}

/** Step 2: the new phone's first code gets the new recovery codes. */
export async function confirmPhoneReplacement(
  tenantId: string,
  setupToken: string,
  code: string
): Promise<string[]> {
  return confirmRecovery(
    await findRecovery(setupToken, { tenantId, dashboard: false }),
    code
  );
}

/** Step 3: replaces the phone and signs its owner in, or does neither. */
export async function finishPhoneReplacement(
  input: SignInMeta & { tenantId: string; setupToken: string }
): Promise<MfaVerifyOutput> {
  const { tenantId, setupToken, ...meta } = input;
  const enrollment = await findRecovery(setupToken, {
    tenantId,
    dashboard: false,
  });
  const userId = enrollment.userId!;
  const account = { tenantId, userId };

  let freezeLink = "";
  const issued = await completeSignIn(
    { tenantId, userId, challengeId: enrollment.challengeId! },
    meta,
    "phone_replaced",
    async (db, user) => {
      ({ freezeLink } = await replacePhone(db, account, enrollment, user));
      await logEvent(db, account, "mfa_phone_replaced", meta);
    }
  );
  notifyOwner(account, { kind: "phone_replaced", link: freezeLink }, meta);
  return { ...issued, recoveryCodesLeft: RECOVERY_CODE_COUNT };
}

/**
 * Signs in someone whose second step was right. `useUp` marks the challenge
 * and the code as used, in the same transaction, and throws if they no longer
 * count: then nobody is signed in and nothing is used up.
 */
async function completeSignIn(
  signIn: { tenantId: string; userId: string; challengeId: string },
  meta: SignInMeta,
  completedVia: "mfa" | "recovery_code" | "phone_replaced",
  useUp: (db: NodePgDatabase, user: User) => Promise<void>
): Promise<MfaVerifyOutput> {
  const { tenantId, userId, challengeId } = signIn;
  const { ipAddress, userAgent, fingerprint, isMobileApp } = meta;

  const [tenant] = await schema.adminDb
    .select({ privateKeyEncrypted: tenants.privateKeyEncrypted })
    .from(tenants)
    .where(eq(tenants.id, tenantId))
    .limit(1);

  if (!tenant?.privateKeyEncrypted) {
    throw new AuthenticationError("Tenant configuration error.");
  }
  const { privateKeyEncrypted } = tenant;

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
    if (user.blockedAt) throw accountBlocked();
    if (user.frozenAt) throw accountFrozen({ userId });
    await useUp(drizzle(client), user);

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
          // Longer than a sign-in stays open: 30 minutes with two more codes.
          gte(riskLogs.createdAt, new Date(Date.now() - 60 * 60 * 1000)),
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
      userAgent,
      ipAddress,
      lastUsedAt: new Date(),
    });

    const { refreshToken, cookieMaxAgeSeconds } =
      await issueInitialRefreshToken({
        client,
        tenantId,
        userId: user.id,
        sessionId,
        isMobileApp,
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
        completed_via: completedVia,
      } as unknown as Record<string, number>,
    });
    await emitEvent(
      tenantDb,
      { tenantId, userId: user.id },
      "sign_in.succeeded",
      {
        riskScore:
          signInFeatures?.score_source === "model"
            ? requestMeta.riskScore
            : null,
        codeAsked: true,
        ipAddress: requestMeta.ipAddress,
        userAgent: requestMeta.userAgent,
      }
    );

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
