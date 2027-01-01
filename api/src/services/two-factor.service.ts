/**
 * Two-factor authentication and recovery codes, for users of customers' apps
 * and for the customers' own dashboard logins alike.
 *
 * The rules everything here keeps to:
 *  - A recovery code replaces the phone, never the password, and only at the
 *    second step of a sign-in. Settings take the password and an app code.
 *  - Nothing changes until the new recovery codes were shown and confirmed.
 *    Until then it is a row in mfa_enrollments, and the old ones keep working.
 *  - A code is used up in the transaction that saves what it was for.
 *  - The owner gets an email about every change.
 */
import { randomBytes } from "crypto";
import { and, eq, gt, inArray, isNull, sql } from "drizzle-orm";
import { generateSecret, generateURI, verify } from "otplib";
import QRCode from "qrcode";
import { env } from "../config/env";
import { adminDb } from "../db";
import {
  mfaEnrollments,
  otpTokens,
  recoveryCodes,
  tenants,
  type EnrollmentPurpose,
  type MfaEnrollment,
} from "../db/schema";
import {
  accountKey,
  limitWrongAnswers,
  resetAccountLimits,
  takeSignInCode,
} from "../lib/account-limits";
import { inBackground } from "../lib/background";
import {
  chargeAttempt,
  checkEmailedCode,
  codeRefused,
  consumeToken,
  MAX_ATTEMPTS,
  revokeToken,
} from "../lib/otp-attempts";
import { findRecoveryCode, makeRecoveryCodes } from "../lib/recovery-codes";
import { redis } from "../lib/redis";
import {
  decryptMfaSecret,
  encryptMfaSecret,
  generateOtp,
  sha256,
  verifyPassword,
} from "../utils/crypto";
import {
  AppError,
  AuthenticationError,
  NotFoundError,
  ValidationError,
} from "../utils/error";
import {
  accountFrozen,
  cancelOpenSteps,
  clearPassword,
  endSessions,
  findAccount,
  inTransaction,
  logEvent,
  ownedBy,
  removeRecoveryCodes,
  updateAccount,
  type Account,
  type AccountState,
  type Db,
  type Visitor,
} from "./account";
import {
  sendOtpEmail,
  sendSecurityNotice,
  type SecurityNotice,
} from "./email.service";
import { sendCounted } from "./metering.service";
import { emitEvent } from "./webhook-events.service";

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
/** Long enough to install an app and to write the codes down. */
const ENROLLMENT_LIFETIME = 30 * MINUTE;
export const FREEZE_LINK_LIFETIME = 72 * HOUR;

const newToken = () => randomBytes(32).toString("hex");

// ─── Emails to the owner ──────────────────────────────────────────────────────

type NoticeDetails = Omit<SecurityNotice, "appName" | "at" | "ipAddress">;

async function emailOwner(
  account: Account,
  notice: NoticeDetails,
  visitor: Visitor = {}
): Promise<void> {
  const [state, [tenant]] = await Promise.all([
    findAccount(adminDb, account),
    adminDb
      .select({ name: tenants.name })
      .from(tenants)
      .where(eq(tenants.id, account.tenantId)),
  ]);
  if (!state || !tenant) return;
  // Not counted: an app that used up its emails must not leave its users
  // without these.
  await sendSecurityNotice(state.email, {
    ...notice,
    appName: account.userId === null ? null : tenant.name,
    at: new Date(),
    ipAddress: visitor.ipAddress ?? null,
  });
}

/** After the change was saved. Tries again if the email provider is down. */
export function notifyOwner(
  account: Account,
  notice: NoticeDetails,
  visitor: Visitor = {}
): void {
  inBackground(`security_notice_${notice.kind}`, async () => {
    for (const wait of [1000, 5000]) {
      try {
        return await emailOwner(account, notice, visitor);
      } catch {
        await new Promise((resolve) => setTimeout(resolve, wait));
      }
    }
    await emailOwner(account, notice, visitor);
  });
}

/** A link in an email that does one thing, once. */
export async function makeSecurityLink(
  db: Db,
  account: Account,
  type: "security_freeze" | "mfa_reset_cancel",
  lifetime: number
): Promise<string> {
  const token = newToken();
  await db.insert(otpTokens).values({
    ...account,
    tokenHash: sha256(token),
    type,
    expiresAt: new Date(Date.now() + lifetime),
  });
  // After the #, which browsers don't send: it stays out of logs.
  return `${env.DASHBOARD_URL}/account-security#${token}`;
}

// ─── Proof ────────────────────────────────────────────────────────────────────

/** An authenticator code changes every 30 seconds. */
const TOTP_STEP_SECONDS = 30;

/**
 * Accepts the current code and the ones just before and after it, so a code
 * typed as it changes, or from a phone whose clock is a little off, still
 * works. RFC 6238 (section 5.2) recommends allowing no more than one step, and
 * requires that each code works once: someone who sees a code being typed must
 * not be able to use it as well. `who` is whose code it is.
 */
export async function verifyTotpCode(
  who: string,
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
    `totp-used:${who}:${result.timeStep}`,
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

/** What someone signed in enters again before they may change two-factor. */
export interface Proof {
  password?: string;
  /** Instead of the password, for accounts that have none. */
  emailCode?: string;
  /** From the authenticator app. */
  code?: string;
}

/**
 * Throws unless `proof` shows that this is the owner and not just someone with
 * their session: the password, and the app's code when two-factor is on. A
 * mailbox alone is never enough for an account that has a password.
 *
 * Returns the emailed code that was used, for proofStillHolds().
 */
export async function proveOwner(
  account: Account,
  state: AccountState,
  proof: Proof
): Promise<string | null> {
  const { passwordHash, mfaEnabled, mfaSecret } = state;
  if (passwordHash && !proof.password) {
    throw new ValidationError(
      "Enter your password. If this screen doesn't ask for it, the app needs a newer version of the SentinelAuth SDK.",
      "PASSWORD_REQUIRED"
    );
  }
  if (!passwordHash && !proof.emailCode) {
    throw new ValidationError(
      "Enter the code we emailed you. If this screen doesn't ask for it, the app needs a newer version of the SentinelAuth SDK.",
      "EMAIL_CODE_REQUIRED"
    );
  }
  if (mfaEnabled && !proof.code) {
    throw new ValidationError("Enter the code from your authenticator app.");
  }
  // Limited: a stolen session gets this far, and must not be a way to find out
  // the password.
  return limitWrongAnswers(account, async () => {
    let emailCodeId: string | null = null;
    if (passwordHash) {
      if (!(await verifyPassword(passwordHash, proof.password!))) {
        throw new AuthenticationError("Invalid Password!");
      }
    } else {
      emailCodeId = await checkEmailedCode({
        ...account,
        type: "mfa_proof",
        code: proof.emailCode!,
      });
    }
    if (
      mfaEnabled &&
      !(await verifyTotpCode(accountKey(account), mfaSecret!, proof.code!))
    ) {
      throw new AuthenticationError("Invalid authentication code!");
    }
    return emailCodeId;
  });
}

/**
 * Locks the account and makes sure it is still what the proof was checked
 * against: checking takes a moment, and the password or phone may have been
 * changed meanwhile.
 */
export async function proofStillHolds(
  db: Db,
  account: Account,
  seen: AccountState,
  emailCodeId: string | null
): Promise<void> {
  const now = await findAccount(db, account, true);
  if (now?.frozenAt) throw accountFrozen(account);
  if (
    !now ||
    now.passwordHash !== seen.passwordHash ||
    now.mfaEnabled !== seen.mfaEnabled ||
    now.mfaSecret !== seen.mfaSecret
  ) {
    throw new AuthenticationError(
      "Your account changed in the meantime. Please try again."
    );
  }
  if (emailCodeId && !(await consumeToken(emailCodeId, db))) {
    throw codeRefused();
  }
}

export async function requireAccount(account: Account): Promise<AccountState> {
  const state = await inTransaction(account, (db) => findAccount(db, account));
  if (!state) throw new NotFoundError("User");
  return state;
}

/** Emails the code that stands in for a password in accounts without one. */
export async function sendProofCode(account: Account): Promise<void> {
  const { email, passwordHash } = await requireAccount(account);
  if (passwordHash) {
    throw new ValidationError("Enter your password instead.");
  }
  await takeSignInCode(account);
  const { rawOtp, otpHash } = generateOtp();
  // Sent before it is stored: if that fails, the earlier code keeps working.
  await sendCounted(account.tenantId, "existing", (appName) =>
    sendOtpEmail(email, rawOtp, "mfa_change", appName)
  );
  await inTransaction(account, async (db) => {
    await db
      .update(otpTokens)
      .set({ usedAt: new Date() })
      .where(
        and(
          ownedBy(otpTokens, account),
          eq(otpTokens.type, "mfa_proof"),
          isNull(otpTokens.usedAt)
        )
      );
    await db.insert(otpTokens).values({
      ...account,
      tokenHash: otpHash,
      type: "mfa_proof",
      expiresAt: new Date(Date.now() + 10 * MINUTE),
    });
  });
}

// ─── Settings ─────────────────────────────────────────────────────────────────

const countCodes = async (db: Db, account: Account): Promise<number> => {
  const [{ left }] = await db
    .select({ left: sql<number>`count(*)::int` })
    .from(recoveryCodes)
    .where(and(ownedBy(recoveryCodes, account), isNull(recoveryCodes.usedAt)));
  return left;
};

export interface TwoFactorStatus {
  mfaEnabled: boolean;
  /** No password: they sign in with Google, and prove it's them by email. */
  hasPassword: boolean;
  recoveryCodesLeft: number;
}

export async function getTwoFactorStatus(
  account: Account
): Promise<TwoFactorStatus> {
  return inTransaction(account, async (db) => {
    const state = await findAccount(db, account);
    if (!state) throw new NotFoundError("User");
    return {
      mfaEnabled: state.mfaEnabled,
      hasPassword: Boolean(state.passwordHash),
      recoveryCodesLeft: await countCodes(db, account),
    };
  });
}

async function openEnrollment(
  db: Db,
  account: Account,
  purpose: EnrollmentPurpose,
  values: Partial<typeof mfaEnrollments.$inferInsert>
): Promise<string> {
  const token = newToken();
  // Starting over replaces what was left open. Not for a lost phone: someone
  // else with a code could keep stopping the owner that way.
  if (purpose !== "recovery") {
    await db
      .delete(mfaEnrollments)
      .where(
        and(
          ownedBy(mfaEnrollments, account),
          eq(mfaEnrollments.purpose, purpose)
        )
      );
  }
  await db.insert(mfaEnrollments).values({
    ...values,
    ...account,
    purpose,
    tokenHash: sha256(token),
    expiresAt: new Date(Date.now() + ENROLLMENT_LIFETIME),
  });
  return token;
}

const openAs = (token: string, purposes: EnrollmentPurpose[]) =>
  and(
    eq(mfaEnrollments.tokenHash, sha256(token)),
    inArray(mfaEnrollments.purpose, purposes),
    gt(mfaEnrollments.expiresAt, sql`NOW()`)
  );

export interface NewPhone {
  setupToken: string;
  secret: string;
  qrCodeDataUri: string;
}

async function newPhone(account: Account, email: string) {
  const [tenant] = await adminDb
    .select({ name: tenants.name })
    .from(tenants)
    .where(eq(tenants.id, account.tenantId));
  const secret = generateSecret();
  const qrCodeDataUri = await QRCode.toDataURL(
    generateURI({
      label: email,
      issuer:
        account.userId === null
          ? "SentinelAuth"
          : tenant?.name || "SentinelAuth",
      secret,
    })
  );
  return { secret, qrCodeDataUri, secretEncrypted: encryptMfaSecret(secret) };
}

/** Turning two-factor on, step 1: the QR code. */
export async function startSetup(
  account: Account,
  proof: Proof
): Promise<NewPhone> {
  const state = await requireAccount(account);
  if (state.mfaEnabled) throw new ValidationError("MFA is already Enabled!");
  const emailCodeId = await proveOwner(account, state, proof);
  const { secret, qrCodeDataUri, secretEncrypted } = await newPhone(
    account,
    state.email
  );
  const setupToken = await inTransaction(account, async (db) => {
    await proofStillHolds(db, account, state, emailCodeId);
    return openEnrollment(db, account, "setup", { secretEncrypted });
  });
  return { setupToken, secret, qrCodeDataUri };
}

const startAgain = () =>
  new ValidationError(
    "This setup has expired or was replaced by a newer one. Start again."
  );

/** The app's first code was right: makes the recovery codes to show. */
async function issueCodes(
  enrollment: MfaEnrollment,
  code: string
): Promise<string[]> {
  const account: Account = enrollment;
  if (
    !(await verifyTotpCode(
      accountKey(account),
      enrollment.secretEncrypted!,
      code
    ))
  ) {
    throw new AuthenticationError("Invalid authentication code");
  }
  const { codes, setId, hashes } = makeRecoveryCodes(accountKey(account));
  const updated = await adminDb
    .update(mfaEnrollments)
    .set({ setId, codeHashes: hashes })
    .where(eq(mfaEnrollments.id, enrollment.id))
    .returning({ id: mfaEnrollments.id });
  if (updated.length === 0) throw startAgain();
  return codes;
}

/** Step 2: the app works, here are the recovery codes. */
export async function confirmSetup(
  account: Account,
  setupToken: string,
  code: string
): Promise<string[]> {
  const [enrollment] = await inTransaction(account, (db) =>
    db
      .select()
      .from(mfaEnrollments)
      .where(
        and(ownedBy(mfaEnrollments, account), openAs(setupToken, ["setup"]))
      )
  );
  if (!enrollment) throw startAgain();
  return issueCodes(enrollment, code);
}

/** New recovery codes for someone who still has their phone. */
export async function startNewCodes(
  account: Account,
  proof: Proof
): Promise<{ setupToken: string; recoveryCodes: string[] }> {
  const state = await requireAccount(account);
  if (!state.mfaEnabled) throw new ValidationError("MFA is not enabled.");
  const emailCodeId = await proveOwner(account, state, proof);
  const { codes, setId, hashes } = makeRecoveryCodes(accountKey(account));
  const setupToken = await inTransaction(account, async (db) => {
    await proofStillHolds(db, account, state, emailCodeId);
    return openEnrollment(db, account, "codes", { setId, codeHashes: hashes });
  });
  return { setupToken, recoveryCodes: codes };
}

async function saveCodes(
  db: Db,
  account: Account,
  { setId, codeHashes }: MfaEnrollment
): Promise<void> {
  await removeRecoveryCodes(db, account);
  await db
    .insert(recoveryCodes)
    .values(
      codeHashes.map((codeHash) => ({ ...account, setId: setId!, codeHash }))
    );
}

/** The last step: the codes are saved, so now it counts. */
export async function finishSetup(
  account: Account,
  setupToken: string,
  visitor: Visitor
): Promise<void> {
  const purpose = await inTransaction(account, async (db) => {
    const state = await findAccount(db, account, true);
    if (state?.frozenAt) throw accountFrozen(account);
    const [enrollment] = await db
      .delete(mfaEnrollments)
      .where(
        and(
          ownedBy(mfaEnrollments, account),
          openAs(setupToken, ["setup", "codes"])
        )
      )
      .returning();
    if (!state || !enrollment) throw startAgain();
    if (enrollment.codeHashes.length === 0) {
      throw new ValidationError("Enter the code from your app first.");
    }
    // Setting up is for accounts without two-factor, new codes for the others.
    const isSetup = enrollment.purpose === "setup";
    if (state.mfaEnabled === isSetup) throw startAgain();
    if (isSetup) {
      await updateAccount(db, account, {
        mfaEnabled: true,
        mfaSecret: enrollment.secretEncrypted,
      });
    }
    await saveCodes(db, account, enrollment);
    await logEvent(
      db,
      account,
      isSetup ? "mfa_enabled" : "mfa_recovery_codes_renewed",
      visitor
    );
    return enrollment.purpose;
  });
  notifyOwner(
    account,
    { kind: purpose === "setup" ? "two_factor_on" : "codes_renewed" },
    visitor
  );
}

/** Off, with everything that belonged to it. */
async function removeTwoFactor(db: Db, account: Account): Promise<void> {
  await updateAccount(db, account, { mfaEnabled: false, mfaSecret: null });
  await removeRecoveryCodes(db, account);
  await cancelOpenSteps(db, account);
}

export async function turnOff(
  account: Account,
  proof: Proof,
  visitor: Visitor
): Promise<void> {
  const state = await requireAccount(account);
  if (!state.mfaEnabled || !state.mfaSecret) {
    throw new ValidationError("MFA is not enabled.");
  }
  const emailCodeId = await proveOwner(account, state, proof);
  await inTransaction(account, async (db) => {
    await proofStillHolds(db, account, state, emailCodeId);
    await removeTwoFactor(db, account);
    await logEvent(db, account, "mfa_disabled", visitor);
  });
  notifyOwner(account, { kind: "two_factor_off" }, visitor);
}

// ─── The second step of a sign-in ─────────────────────────────────────────────

/** What is typed at the second step: one of the two. */
export interface SecondStep {
  code?: string;
  recoveryCode?: string;
}

/** A sign-in that waits for its second step, with the account's settings. */
export interface OpenSignIn {
  account: Account;
  challengeId: string;
  mfaEnabled: boolean;
  mfaSecret: string | null;
}

export const invalidChallenge = () =>
  new AuthenticationError("Invalid or expired session challenge!");

/**
 * Checks the second step. Five wrong answers end the sign-in. Wrong app codes
 * also count against the account; wrong recovery codes don't, because nobody
 * can guess one, and someone could otherwise lock the owner out of the very
 * thing that lets them back in.
 *
 * `emailedCode` finds the code of a sign-in on an account without two-factor.
 */
export async function checkSecondStep(
  { account, challengeId, mfaEnabled, mfaSecret }: OpenSignIn,
  { code, recoveryCode }: SecondStep,
  logFailure: () => Promise<void>,
  emailedCode: (code: string) => Promise<string | null> = async () => null
): Promise<{ recoveryCodeId?: string; emailedCodeId?: string }> {
  const attempts = await chargeAttempt(challengeId);
  if (attempts === null) throw invalidChallenge();
  const usesApp = mfaEnabled && mfaSecret;

  const wrong = async () => {
    await logFailure();
    if (attempts >= MAX_ATTEMPTS) {
      await revokeToken(challengeId);
      return new AuthenticationError(
        "Submitted wrong code too many times. Request a new one."
      );
    }
    // The same for a wrong recovery code, a used one, and no codes at all.
    return new AuthenticationError(
      recoveryCode === undefined
        ? "Invalid authentication code."
        : "That recovery code doesn't work. Check it, or use another one."
    );
  };

  if (recoveryCode !== undefined) {
    const stored = usesApp
      ? await inTransaction(account, (db) =>
          db
            .select()
            .from(recoveryCodes)
            .where(
              and(ownedBy(recoveryCodes, account), isNull(recoveryCodes.usedAt))
            )
        )
      : [];
    const found = findRecoveryCode(recoveryCode, stored, accountKey(account));
    if (!found) throw await wrong();
    return { recoveryCodeId: found.id };
  }

  return limitWrongAnswers(account, async () => {
    if (usesApp) {
      if (await verifyTotpCode(accountKey(account), mfaSecret, code!)) {
        return {};
      }
    } else {
      const emailedCodeId = await emailedCode(code!);
      if (emailedCodeId) return { emailedCodeId };
    }
    throw await wrong();
  });
}

/**
 * Uses a recovery code up, inside the transaction that signs its owner in.
 * Returns how many are left; null if someone else was quicker.
 */
export async function spendRecoveryCode(
  db: Db,
  account: Account,
  recoveryCodeId: string
): Promise<number | null> {
  const used = await db
    .update(recoveryCodes)
    .set({ usedAt: new Date() })
    .where(
      and(
        ownedBy(recoveryCodes, account),
        eq(recoveryCodes.id, recoveryCodeId),
        isNull(recoveryCodes.usedAt)
      )
    )
    .returning({ id: recoveryCodes.id });
  return used.length === 0 ? null : countCodes(db, account);
}

// ─── A lost phone ─────────────────────────────────────────────────────────────

/**
 * Step 1: a right recovery code gets the QR code for a new phone. The owner is
 * emailed first. If that isn't possible it stops here: nobody gets to replace
 * the phone unnoticed.
 */
export async function startRecovery(
  signIn: OpenSignIn,
  recoveryCodeId: string,
  visitor: Visitor
): Promise<NewPhone> {
  const { account, challengeId } = signIn;
  const noticeKey = `recovery-notice:${recoveryCodeId}`;
  if (await redis.set(noticeKey, "1", "EX", (HOUR / 1000) * 24, "NX")) {
    try {
      const link = await makeSecurityLink(
        adminDb,
        account,
        "security_freeze",
        FREEZE_LINK_LIFETIME
      );
      await emailOwner(account, { kind: "phone_replacing", link }, visitor);
    } catch (error) {
      await redis.del(noticeKey);
      console.error(
        JSON.stringify({
          signal: "recovery_notice_not_sent",
          error: error instanceof Error ? error.message : String(error),
        })
      );
      throw new AppError(
        "We couldn't email you about this, so nothing was changed. Try again in a moment.",
        503,
        "EMAIL_UNAVAILABLE"
      );
    }
  }

  const { email } = await requireAccount(account);
  const { secret, qrCodeDataUri, secretEncrypted } = await newPhone(
    account,
    email
  );
  const setupToken = await inTransaction(account, async (db) => {
    const state = await findAccount(db, account, true);
    if (state?.frozenAt) throw accountFrozen(account);
    await logEvent(db, account, "mfa_phone_replacement_started", visitor);
    return openEnrollment(db, account, "recovery", {
      secretEncrypted,
      challengeId,
      recoveryCodeId,
    });
  });
  return { setupToken, secret, qrCodeDataUri };
}

const recoveryExpired = () =>
  new AuthenticationError(
    "This took too long, or the account changed meanwhile. Sign in again."
  );

/** The open replacement behind a token. Whose it is, the token says. */
export async function findRecovery(
  setupToken: string,
  of: { tenantId?: string; dashboard: boolean }
): Promise<MfaEnrollment> {
  const [enrollment] = await adminDb
    .select()
    .from(mfaEnrollments)
    .where(
      and(
        openAs(setupToken, ["recovery"]),
        of.tenantId ? eq(mfaEnrollments.tenantId, of.tenantId) : undefined,
        of.dashboard
          ? isNull(mfaEnrollments.userId)
          : sql`${mfaEnrollments.userId} IS NOT NULL`
      )
    );
  if (!enrollment) throw recoveryExpired();
  return enrollment;
}

/** Step 2: the new phone works, here are the new codes. */
export const confirmRecovery = issueCodes;

/**
 * Step 3, inside the transaction that signs the owner in. Until here the old
 * phone and codes still work; from here on only the new ones do, and every
 * other session has ended. `db` must hold the lock on the account.
 */
export async function replacePhone(
  db: Db,
  account: Account,
  enrollment: MfaEnrollment,
  state: Pick<AccountState, "mfaEnabled">
): Promise<{ freezeLink: string }> {
  const [open] = await db
    .delete(mfaEnrollments)
    .where(
      and(
        eq(mfaEnrollments.id, enrollment.id),
        gt(mfaEnrollments.expiresAt, sql`NOW()`)
      )
    )
    .returning();
  if (!open || open.codeHashes.length === 0 || !state.mfaEnabled) {
    throw recoveryExpired();
  }
  // Neither may have been used, or cancelled by a password reset, meanwhile.
  if (
    !(await consumeToken(open.challengeId!, db)) ||
    (await spendRecoveryCode(db, account, open.recoveryCodeId!)) === null
  ) {
    throw recoveryExpired();
  }
  await updateAccount(db, account, { mfaSecret: open.secretEncrypted });
  await saveCodes(db, account, open);
  await cancelOpenSteps(db, account);
  await endSessions(db, account);
  return {
    freezeLink: await makeSecurityLink(
      db,
      account,
      "security_freeze",
      FREEZE_LINK_LIFETIME
    ),
  };
}

// ─── “This wasn't me”, and getting an account back ────────────────────────────

export interface SecurityLinkResult {
  result: "frozen" | "cancelled";
  kind: "user" | "customer";
}

/**
 * What the button behind a link in our emails does. A freeze stops everyone,
 * the owner too: whoever holds the phone or the mailbox now can't be told
 * apart from here, so a person has to sort it out.
 */
export async function openSecurityLink(
  token: string,
  visitor: Visitor
): Promise<SecurityLinkResult> {
  const expired = () =>
    new AuthenticationError("This link has expired or was already used.");
  const [link] = await adminDb
    .select()
    .from(otpTokens)
    .where(
      and(
        eq(otpTokens.tokenHash, sha256(token)),
        inArray(otpTokens.type, ["security_freeze", "mfa_reset_cancel"]),
        isNull(otpTokens.usedAt),
        gt(otpTokens.expiresAt, sql`NOW()`)
      )
    );
  if (!link) throw expired();

  const { tenantId, userId } = link;
  const account: Account = { tenantId, userId };
  const freezes = link.type === "security_freeze";
  await inTransaction(account, async (db) => {
    await findAccount(db, account, true);
    if (!(await consumeToken(link.id, db))) throw expired();
    if (freezes) {
      await updateAccount(db, account, { frozenAt: new Date() });
      await cancelOpenSteps(db, account);
      await endSessions(db, account);
      await logEvent(db, account, "account_frozen", visitor);
      if (userId !== null) {
        await emitEvent(db, { tenantId, userId }, "user.frozen", {});
      }
    } else {
      await db
        .update(tenants)
        .set({ mfaResetRequestedAt: null })
        .where(eq(tenants.id, tenantId));
      await logEvent(db, account, "mfa_reset_cancelled", visitor);
    }
  });
  return {
    result: freezes ? "frozen" : "cancelled",
    kind: userId === null ? "customer" : "user",
  };
}

/**
 * Turns two-factor off for someone who can't: they lost phone and codes, or
 * their account is frozen. A person must have checked who is asking. A frozen
 * account, or any with `newPassword`, loses its password too, and only its
 * mailbox gets a new one. `check` runs once nobody else can change the account.
 */
export async function resetTwoFactor(
  account: Account,
  options: {
    visitor?: Visitor;
    newPassword?: boolean;
    check?: (db: Db) => Promise<void>;
  } = {}
): Promise<{ wasFrozen: boolean }> {
  const { visitor, newPassword = false, check } = options;
  const wasFrozen = await inTransaction(account, async (db) => {
    const state = await findAccount(db, account, true);
    if (!state) throw new NotFoundError("User");
    await check?.(db);
    const frozen = state.frozenAt !== null;
    if (!frozen && !state.mfaEnabled) {
      throw new ValidationError(
        "Two-factor is off and the account isn't frozen: nothing to reset."
      );
    }
    await removeTwoFactor(db, account);
    await updateAccount(db, account, { frozenAt: null });
    if (account.userId === null) {
      await db
        .update(tenants)
        .set({ mfaResetRequestedAt: null })
        .where(eq(tenants.id, account.tenantId));
    }
    if (frozen || newPassword) await clearPassword(db, account);
    await endSessions(db, account);
    // Old links could freeze the account again.
    await db
      .update(otpTokens)
      .set({ usedAt: new Date() })
      .where(
        and(
          ownedBy(otpTokens, account),
          inArray(otpTokens.type, [
            "security_freeze",
            "mfa_reset_cancel",
            "password_reset",
          ]),
          isNull(otpTokens.usedAt)
        )
      );
    await logEvent(
      db,
      account,
      frozen ? "account_unfrozen" : "mfa_reset",
      visitor
    );
    return frozen;
  });
  await resetAccountLimits(account);
  notifyOwner(account, {
    kind: "two_factor_reset",
    needsNewPassword: wasFrozen || newPassword,
  });
  return { wasFrozen };
}
