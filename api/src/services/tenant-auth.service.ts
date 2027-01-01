import { and, eq, gt, isNotNull, isNull, sql } from "drizzle-orm";
import {
  checkEmailedCode,
  codeRefused,
  consumeToken,
} from "../lib/otp-attempts";
import { resetAccountLimits, resetLoginLimits } from "../lib/account-limits";
import { inBackground } from "../lib/background";
import { adminDb } from "../db";
import { otpTokens, riskLogs, tenants, tenantSessions } from "../db/schema";
import { AuthenticationError, ValidationError } from "../utils/error";
import {
  burnPasswordCheck,
  generateOtp,
  hashPassword,
  sha256,
  verifyPassword,
} from "../utils/crypto";
import { randomBytes } from "crypto";
import {
  accountFrozen,
  cancelOpenSteps,
  endSessions,
  findAccount,
  logEvent,
  type Account,
  type AccountState,
  type Db,
  type Visitor,
} from "./account";
import { assertDashboardIsOpen } from "./account-status";
import { sendOtpEmail } from "./email.service";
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
import { isPasswordPwned } from "./hibp.service";
import { emailNotVerified } from "./signup-code.service";
import { resendTenantCode } from "./tenant.service";
import { limit, otpLayer, isRateLimitDisabled } from "../lib/rate-limiter";

export interface TenantLoginInput {
  adminEmail: string;
  password: string;
}

/** A session: `rawToken` goes into the cookie. */
export interface DashboardLogin {
  rawToken: string;
  tenantId: string;
  tenantName: string;
}

/** Or, with two-factor on, a challenge for the second step. */
export type TenantLoginOutput =
  | ({ mfaRequired: false } & DashboardLogin)
  | { mfaRequired: true; sessionChallenge: string };

const SESSION_LIFETIME = 24 * 60 * 60 * 1000;
const CHALLENGE_LIFETIME = 5 * 60 * 1000;

/** The customer's own login, as the two-factor service sees it. */
export const dashboardAccount = (tenantId: string): Account => ({
  tenantId,
  userId: null,
});

/** Call with the account locked, so that suspending it has to wait. */
async function assertMayEnter(db: Db, tenantId: string): Promise<void> {
  const [status] = await db
    .select({ suspendedAt: tenants.suspendedAt, closedAt: tenants.closedAt })
    .from(tenants)
    .where(eq(tenants.id, tenantId));
  assertDashboardIsOpen(status);
}

async function startSession(
  db: Db,
  tenantId: string,
  { userAgent, ipAddress }: Visitor
): Promise<string> {
  const rawToken = randomBytes(32).toString("hex");
  await db.insert(tenantSessions).values({
    tenantId,
    tokenHash: sha256(rawToken),
    expiresAt: new Date(Date.now() + SESSION_LIFETIME),
    userAgent,
    ipAddress,
  });
  return rawToken;
}

export async function loginTenant(
  input: TenantLoginInput,
  visitor: Visitor
): Promise<TenantLoginOutput> {
  const { adminEmail, password } = input;

  //finding tenant by email
  const [tenant] = await adminDb
    .select({
      id: tenants.id,
      name: tenants.name,
      passwordHash: tenants.passwordHash,
      isVerified: tenants.isVerified,
      adminEmail: tenants.adminEmail,
    })
    .from(tenants)
    .where(eq(tenants.adminEmail, adminEmail))
    .limit(1);

  if (!tenant) {
    // Same work and same answer as a wrong password: no enumeration by
    // message or by timing.
    await burnPasswordCheck(password);
    throw new AuthenticationError("Invalid email or password.");
  }

  // Nobody owns the account until its email is confirmed, so any password
  // leads to the code; the one entered with the code is kept.
  if (!tenant.isVerified) {
    throw emailNotVerified(await resendTenantCode(tenant, password));
  }

  const valid = await verifyPassword(tenant.passwordHash, password);
  if (!valid) {
    throw new AuthenticationError("Invalid email or password.");
  }

  const account = dashboardAccount(tenant.id);
  return adminDb.transaction(async (tx) => {
    // Checking the password takes a moment. If it was reset meanwhile, this
    // login is refused; a reset that comes later waits, and ends the session.
    const current = await findAccount(tx, account, true);
    if (current?.passwordHash !== tenant.passwordHash) {
      throw new AuthenticationError("Invalid email or password.");
    }
    await assertMayEnter(tx, tenant.id);
    if (current.frozenAt) throw accountFrozen(account);
    if (current.mfaEnabled) {
      const sessionChallenge = randomBytes(32).toString("hex");
      await tx.insert(otpTokens).values({
        ...account,
        tokenHash: sha256(sessionChallenge),
        type: "mfa_challenge",
        expiresAt: new Date(Date.now() + CHALLENGE_LIFETIME),
      });
      return { mfaRequired: true, sessionChallenge };
    }
    return {
      mfaRequired: false,
      rawToken: await startSession(tx, tenant.id, visitor),
      tenantId: tenant.id,
      tenantName: tenant.name,
    };
  });
}

// ─── The second step ──────────────────────────────────────────────────────────

async function findSignIn(sessionChallenge: string): Promise<OpenSignIn> {
  const [found] = await adminDb
    .select({
      challengeId: otpTokens.id,
      tenantId: tenants.id,
      mfaEnabled: tenants.mfaEnabled,
      mfaSecret: tenants.mfaSecret,
    })
    .from(otpTokens)
    .innerJoin(tenants, eq(tenants.id, otpTokens.tenantId))
    .where(
      and(
        eq(otpTokens.type, "mfa_challenge"),
        // Not a sign-in of one of the customer's users.
        isNull(otpTokens.userId),
        eq(otpTokens.tokenHash, sha256(sessionChallenge)),
        isNull(otpTokens.usedAt),
        gt(otpTokens.expiresAt, sql`NOW()`)
      )
    )
    .limit(1);
  if (!found) throw invalidChallenge();
  return { ...found, account: dashboardAccount(found.tenantId) };
}

const checkAnswer = (
  signIn: OpenSignIn,
  answer: SecondStep,
  visitor: Visitor
) =>
  checkSecondStep(signIn, answer, () =>
    logEvent(adminDb, signIn.account, "mfa_failed", visitor)
  );

/**
 * Starts the session of someone whose second step was right. `useUp` marks
 * what they used in the same transaction, and throws if it no longer counts.
 */
async function completeLogin(
  account: Account,
  visitor: Visitor,
  useUp: (db: Db, state: AccountState) => Promise<void>
): Promise<DashboardLogin> {
  const { tenantId } = account;
  return adminDb.transaction(async (tx) => {
    const state = await findAccount(tx, account, true);
    if (!state) throw invalidChallenge();
    await assertMayEnter(tx, tenantId);
    if (state.frozenAt) throw accountFrozen(account);
    await useUp(tx, state);

    // Whoever can sign in like this didn't lose their phone and codes.
    const [stopped] = await tx
      .update(tenants)
      .set({ mfaResetRequestedAt: null })
      .where(
        and(eq(tenants.id, tenantId), isNotNull(tenants.mfaResetRequestedAt))
      )
      .returning({ id: tenants.id });
    if (stopped) await logEvent(tx, account, "mfa_reset_cancelled", visitor);

    const rawToken = await startSession(tx, tenantId, visitor);
    const [{ name }] = await tx
      .select({ name: tenants.name })
      .from(tenants)
      .where(eq(tenants.id, tenantId));
    return { rawToken, tenantId, tenantName: name };
  });
}

export async function verifyDashboardLogin(
  sessionChallenge: string,
  answer: SecondStep,
  visitor: Visitor
): Promise<DashboardLogin & { recoveryCodesLeft?: number }> {
  const signIn = await findSignIn(sessionChallenge);
  const { account, challengeId } = signIn;
  const { recoveryCodeId } = await checkAnswer(signIn, answer, visitor);

  let recoveryCodesLeft: number | undefined;
  const login = await completeLogin(account, visitor, async (db, state) => {
    // Two-factor was changed since the code was checked.
    if (state.mfaSecret !== signIn.mfaSecret) throw invalidChallenge();
    if (!(await consumeToken(challengeId, db))) throw invalidChallenge();
    if (recoveryCodeId) {
      const left = await spendRecoveryCode(db, account, recoveryCodeId);
      if (left === null) throw invalidChallenge();
      recoveryCodesLeft = left;
      await logEvent(db, account, "mfa_recovery_code_used", visitor, { left });
    }
  });
  if (recoveryCodesLeft === undefined) return login;

  notifyOwner(
    account,
    { kind: "recovery_code_used", codesLeft: recoveryCodesLeft },
    visitor
  );
  return { ...login, recoveryCodesLeft };
}

/** A lost phone, in the same three steps as for users (mfa.service.ts). */
export async function startDashboardPhoneReplacement(
  sessionChallenge: string,
  recoveryCode: string,
  visitor: Visitor
): Promise<NewPhone> {
  const signIn = await findSignIn(sessionChallenge);
  const { recoveryCodeId } = await checkAnswer(
    signIn,
    { recoveryCode },
    visitor
  );
  return startRecovery(signIn, recoveryCodeId!, visitor);
}

export async function confirmDashboardPhoneReplacement(
  setupToken: string,
  code: string
): Promise<string[]> {
  return confirmRecovery(
    await findRecovery(setupToken, { dashboard: true }),
    code
  );
}

export async function finishDashboardPhoneReplacement(
  setupToken: string,
  visitor: Visitor
): Promise<DashboardLogin> {
  const enrollment = await findRecovery(setupToken, { dashboard: true });
  const account = dashboardAccount(enrollment.tenantId);
  let freezeLink = "";
  const login = await completeLogin(account, visitor, async (db, state) => {
    ({ freezeLink } = await replacePhone(db, account, enrollment, state));
    await logEvent(db, account, "mfa_phone_replaced", visitor);
  });
  notifyOwner(account, { kind: "phone_replaced", link: freezeLink }, visitor);
  return login;
}

export async function logoutTenant(rawToken: string): Promise<void> {
  const tokenHash = sha256(rawToken);
  await adminDb
    .delete(tenantSessions)
    .where(eq(tenantSessions.tokenHash, tokenHash));
}
export interface SessionValidationResult {
  sessionId: string;
  tenantId: string;
  tenantName: string;
  settings: {
    riskThreshold: number;
    failOpen: boolean;
  };
}

export async function validateDashboardSession(
  rawToken: string
): Promise<SessionValidationResult> {
  const tokenHash = sha256(rawToken);
  const [session] = await adminDb
    .select({
      id: tenantSessions.id,
      tenantId: tenantSessions.tenantId,
      expiresAt: tenantSessions.expiresAt,
    })
    .from(tenantSessions)
    .where(eq(tenantSessions.tokenHash, tokenHash))
    .limit(1);

  if (!session) {
    throw new AuthenticationError("Invalid or expired session");
  }

  if (new Date() > session.expiresAt) {
    await adminDb
      .delete(tenantSessions)
      .where(eq(tenantSessions.id, session.id));
    throw new AuthenticationError("Session has expired.");
  }

  //fetching tenant details
  const [tenant] = await adminDb
    .select({
      name: tenants.name,
      settings: tenants.settings,
      isVerified: tenants.isVerified,
      suspendedAt: tenants.suspendedAt,
      closedAt: tenants.closedAt,
    })
    .from(tenants)
    .where(eq(tenants.id, session.tenantId))
    .limit(1);
  // console.log("Tenant from DB:", JSON.stringify(tenant)); // add this for debugging

  // Suspending or closing deletes the sessions; this is for one that slipped by.
  if (!tenant || tenant.suspendedAt || tenant.closedAt) {
    throw new AuthenticationError("Tenant not found");
  }

  return {
    sessionId: session.id,
    tenantId: session.tenantId,
    tenantName: tenant.name,
    settings: tenant.settings as { riskThreshold: number; failOpen: boolean },
  };
}

export async function tenantForgotPassword(adminEmail: string): Promise<void> {
  // Normalize email before any limit check so the key is canonical.
  const normalizedEmail = adminEmail.trim().toLowerCase();

  // ── Layer 1: OTP generation rate limit ──────────────────────────────────
  // Scope is the fixed label "tenant-admin" because /tenants/* has no tenantId.
  // Apply limit BEFORE DB lookup — consistent timing regardless of whether
  // the email exists, preventing account enumeration via response time.
  if (!isRateLimitDisabled()) {
    const scope = "tenant-admin";
    const otpLimitResult = await limit([
      otpLayer("otp-gen-min:password-reset", scope, normalizedEmail, 1, 1 / 60),
      otpLayer(
        "otp-gen-hour:password-reset",
        scope,
        normalizedEmail,
        5,
        5 / 3600
      ),
      otpLayer(
        "otp-gen-day:password-reset",
        scope,
        normalizedEmail,
        10,
        10 / 86400
      ),
    ]);

    if (!otpLimitResult.allowed) {
      // Log throttle event, then return the same generic success — no enumeration.
      console.warn(
        JSON.stringify({
          signal: "otp_generation_throttled",
          scope,
          eventType: "password_reset",
          // Do NOT log the email — it is PII
        })
      );
      return; // identical response as the success path
    }
  }

  // After the answer: looking the customer up and sending the email take time
  // that would show whether there is an account.
  inBackground("customer_password_reset_code", () =>
    sendResetCode(normalizedEmail)
  );
}

async function sendResetCode(adminEmail: string): Promise<void> {
  const [tenant] = await adminDb
    .select({ id: tenants.id, isVerified: tenants.isVerified })
    .from(tenants)
    .where(eq(tenants.adminEmail, adminEmail))
    .limit(1);
  if (!tenant || !tenant.isVerified) return;

  // Sent before it is stored: if that fails, the earlier code keeps working.
  const { rawOtp, otpHash } = generateOtp();
  await sendOtpEmail(adminEmail, rawOtp, "password_reset", null);
  await adminDb.transaction(async (tx) => {
    await tx
      .update(otpTokens)
      .set({ usedAt: new Date() })
      .where(
        and(
          eq(otpTokens.tenantId, tenant.id),
          // Not the codes of the customer's own users.
          isNull(otpTokens.userId),
          eq(otpTokens.type, "password_reset"),
          isNull(otpTokens.usedAt)
        )
      );
    await tx.insert(otpTokens).values({
      tenantId: tenant.id,
      userId: null,
      tokenHash: otpHash,
      type: "password_reset",
      expiresAt: new Date(Date.now() + 10 * 60 * 1000),
    });
  });
}

export interface TenantResetPasswordInput {
  adminEmail: string;
  otp: string;
  newPassword: string;
}

export async function tenantResetPassword(
  input: TenantResetPasswordInput,
  ipAddress?: string
): Promise<void> {
  const { adminEmail, otp, newPassword } = input;
  // Before the code is used up, so a refused password doesn't cost one.
  if (await isPasswordPwned(newPassword)) {
    throw new ValidationError(
      "This password has appeared in a known data breach. Please choose a different password."
    );
  }

  const [tenant] = await adminDb
    .select({ id: tenants.id, isVerified: tenants.isVerified })
    .from(tenants)
    .where(eq(tenants.adminEmail, adminEmail))
    .limit(1);
  if (!tenant || !tenant.isVerified) throw codeRefused();

  const codeId = await checkEmailedCode({
    tenantId: tenant.id,
    userId: null,
    type: "password_reset",
    code: otp,
  });
  const passwordHash = await hashPassword(newPassword);

  await adminDb.transaction(async (tx) => {
    // First, because it locks the customer: a login that is being finished
    // right now either waits and is refused, or its session is deleted below.
    await tx
      .update(tenants)
      .set({ passwordHash, updatedAt: new Date() })
      .where(eq(tenants.id, tenant.id));
    if (!(await consumeToken(codeId, tx))) throw codeRefused();

    await tx
      .update(otpTokens)
      .set({ usedAt: new Date() })
      .where(
        and(
          eq(otpTokens.tenantId, tenant.id),
          isNull(otpTokens.userId),
          eq(otpTokens.type, "password_reset"),
          isNull(otpTokens.usedAt)
        )
      );
    // The password changed: everyone is signed out, and logins that still
    // wait for their second step are over.
    await cancelOpenSteps(tx, dashboardAccount(tenant.id));
    await endSessions(tx, dashboardAccount(tenant.id));
    await tx.insert(riskLogs).values({
      tenantId: tenant.id,
      userId: null,
      eventType: "tenant_password_reset",
      mfaTriggered: false,
      ipAddress: ipAddress ?? null,
    });
  });
  await resetLoginLimits({ to: "dashboard", email: adminEmail });
  await resetAccountLimits(dashboardAccount(tenant.id));
}
