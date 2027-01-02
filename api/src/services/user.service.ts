import { cancelOpenSteps, endSessions } from "./account";
import { PoolClient } from "pg";
import { ConflictError, ValidationError } from "../utils/error";
import { isPasswordPwned } from "./hibp.service";
import {
  assertPasswordAllowed,
  NEW_CODE_SENT,
  SIGNUP_CODE_MS,
  takeSignupCode,
  waitForCode,
} from "./signup-code.service";
import * as schema from "../db/schema/index";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { withTenant } from "../db/with-tenant";
import { and, eq, isNull } from "drizzle-orm";
import { generateOtp, hashPassword, verifyPassword } from "../utils/crypto";
import { assertAppBotCheck } from "./bot-check.service";
import { sendOtpEmail } from "./email.service";
import { assertSignupsOpen, sendCounted } from "./metering.service";
import { resetAccountLimits, resetLoginLimits } from "../lib/account-limits";
import { inBackground } from "../lib/background";
import { limit, otpLayer, isRateLimitDisabled } from "../lib/rate-limiter";
import {
  checkEmailedCode,
  codeRefused,
  consumeToken,
} from "../lib/otp-attempts";
import { emitEvent } from "./webhook-events.service";

export interface RegisterUserInput {
  tenantId: string;
  email: string;
  password: string;
  /** The form's answer to the app's bot check. */
  botCheckToken?: string;
  /** Sent by the app's own server, which has no browser to check. */
  fromTenantServer?: boolean;
  /** The version the visitor's SDK reports, if it does. */
  sdkVersion?: string | null;
}

export const MIN_PASSWORD_LENGTH = 8;

export async function registerUser(
  input: RegisterUserInput
): Promise<{ message: string }> {
  const { tenantId, email, password } = input;

  const existing = await findUser(tenantId, email);
  // A new code for an account that passed the bot check when it was created.
  if (existing && !existing.isVerified) {
    return { message: await resendSignupCode(existing, password) };
  }
  if (!input.fromTenantServer) {
    await assertAppBotCheck(
      tenantId,
      input.botCheckToken,
      input.sdkVersion ?? null
    );
  }
  if (existing) {
    throw new ConflictError("An account with this email already exists");
  }

  await assertPasswordAllowed(password, MIN_PASSWORD_LENGTH);
  await assertSignupsOpen(tenantId);
  // Counts towards the limit on new codes, but never holds back the first.
  await takeSignupCode(tenantId, email);
  const passwordHash = await hashPassword(password);
  const { rawOtp, otpHash } = generateOtp();

  const userId = await withTenant(tenantId, async (client: PoolClient) => {
    const tenantDb = drizzle(client, { schema });
    const [user] = await tenantDb
      .insert(schema.users)
      .values({ tenantId, email, passwordHash, isVerified: false })
      .onConflictDoNothing()
      .returning({ id: schema.users.id });
    if (!user) return null;

    await tenantDb.insert(schema.riskLogs).values({
      tenantId,
      userId: user.id,
      eventType: "user_registered",
      mfaTriggered: false,
    });
    await storeSignupCode(tenantDb, { tenantId, id: user.id }, otpHash);
    return user.id;
  });
  // The same person clicked twice: the other request created the account.
  if (userId === null) return registerUser(input);

  try {
    await sendCounted(tenantId, "signup", (appName) =>
      sendOtpEmail(email, rawOtp, "email_verification", appName)
    );
  } catch (err) {
    // As if they had never signed up: the next try starts from the beginning.
    await undoSignup(tenantId, userId);
    throw err;
  }
  return {
    message:
      "Registration successful. Check your email for a verification code.",
  };
}

type TenantDb = NodePgDatabase<typeof schema>;

async function storeSignupCode(
  tenantDb: TenantDb,
  user: Pick<schema.User, "id" | "tenantId">,
  otpHash: string
): Promise<void> {
  await tenantDb.insert(schema.otpTokens).values({
    tenantId: user.tenantId,
    userId: user.id,
    tokenHash: otpHash,
    type: "email_verification",
    expiresAt: new Date(Date.now() + SIGNUP_CODE_MS),
  });
}

async function undoSignup(tenantId: string, userId: string): Promise<void> {
  await withTenant(tenantId, async (client: PoolClient) => {
    const tenantDb = drizzle(client, { schema });
    await tenantDb
      .delete(schema.riskLogs)
      .where(eq(schema.riskLogs.userId, userId));
    await tenantDb
      .delete(schema.users)
      .where(
        and(eq(schema.users.id, userId), eq(schema.users.isVerified, false))
      );
  });
}

/**
 * Sends a new code for an account whose email was never confirmed, and
 * returns what to tell the person. See signup-code.service.ts for the rules.
 */
export async function resendSignupCode(
  user: Pick<schema.User, "id" | "tenantId" | "email" | "passwordHash">,
  password: string
): Promise<string> {
  const { tenantId } = user;
  await assertPasswordAllowed(password, MIN_PASSWORD_LENGTH);
  await assertSignupsOpen(tenantId);

  if (
    user.passwordHash &&
    !(await verifyPassword(user.passwordHash, password))
  ) {
    // Two people may be claiming this email, so the stored password can no
    // longer be trusted, not even by a client that sends the code alone.
    await withTenant(tenantId, (client: PoolClient) =>
      drizzle(client, { schema })
        .update(schema.users)
        .set({ passwordHash: null, updatedAt: new Date() })
        .where(
          and(
            eq(schema.users.tenantId, tenantId),
            eq(schema.users.id, user.id),
            // The owner may have confirmed it in the meantime.
            eq(schema.users.isVerified, false)
          )
        )
    );
  }

  const wait = await takeSignupCode(tenantId, user.email);
  if (wait > 0) return waitForCode(wait);

  // Sent before it is stored: if that fails, the earlier code keeps working.
  const { rawOtp, otpHash } = generateOtp();
  await sendCounted(tenantId, "signup", (appName) =>
    sendOtpEmail(user.email, rawOtp, "email_verification", appName)
  );
  await withTenant(tenantId, async (client: PoolClient) => {
    const tenantDb = drizzle(client, { schema });
    await tenantDb
      .update(schema.otpTokens)
      .set({ usedAt: new Date() })
      .where(
        and(
          eq(schema.otpTokens.tenantId, tenantId),
          eq(schema.otpTokens.userId, user.id),
          eq(schema.otpTokens.type, "email_verification"),
          isNull(schema.otpTokens.usedAt)
        )
      );
    await storeSignupCode(tenantDb, user, otpHash);
  });
  return NEW_CODE_SENT;
}

export interface VerifyUserEmailInput {
  tenantId: string;
  email: string;
  otp: string;
  /**
   * The password typed at this sign-up or sign-in. It becomes the account's
   * password, replacing one from an earlier attempt.
   */
  password?: string;
}
export async function verifyUserEmail(
  input: VerifyUserEmailInput
): Promise<{ message: string }> {
  const { tenantId, email, otp, password } = input;
  const user = await findUser(tenantId, email);
  if (!user || user.isVerified) throw codeRefused();

  const codeId = await checkEmailedCode({
    tenantId,
    userId: user.id,
    type: "email_verification",
    code: otp,
  });

  // Only now, so that what is said about the password goes to the owner of
  // the email. A refused password doesn't use the code up.
  let passwordHash = user.passwordHash;
  const replaced =
    password !== undefined &&
    !(passwordHash && (await verifyPassword(passwordHash, password)));
  if (replaced) {
    await assertPasswordAllowed(password, MIN_PASSWORD_LENGTH);
    passwordHash = await hashPassword(password);
  }

  await withTenant(tenantId, async (client: PoolClient) => {
    const tenantDb = drizzle(client, { schema });
    if (!(await consumeToken(codeId, tenantDb))) throw codeRefused();

    await tenantDb
      .update(schema.users)
      .set({
        isVerified: true,
        ...(password !== undefined && { passwordHash }),
        updatedAt: new Date(),
      })
      .where(
        and(eq(schema.users.tenantId, tenantId), eq(schema.users.id, user.id))
      );

    await tenantDb.insert(schema.riskLogs).values({
      tenantId,
      userId: user.id,
      eventType: "email_verified",
      mfaTriggered: false,
      features: replaced ? { password_replaced: true } : null,
    });
    await emitEvent(tenantDb, { tenantId, userId: user.id }, "user.created", {
      email,
      method: "password",
    });
  });
  return { message: "Email Verified Successfully, You may now log in." };
}

async function findUser(
  tenantId: string,
  email: string
): Promise<schema.User | undefined> {
  return withTenant(tenantId, async (client: PoolClient) => {
    const [user] = await drizzle(client, { schema })
      .select()
      .from(schema.users)
      .where(
        and(eq(schema.users.tenantId, tenantId), eq(schema.users.email, email))
      )
      .limit(1);
    return user;
  });
}

export async function userForgotPassword(
  tenantId: string,
  email: string,
  ipAddress?: string
): Promise<void> {
  // Normalize email before any limit check so the key is canonical.
  const normalizedEmail = email.trim().toLowerCase();

  // ── Layer 1: OTP generation rate limit ──────────────────────────────────
  // Scope = tenantId (server-verified, not client-supplied).
  // Must run BEFORE DB lookup so timing is identical whether the user exists.
  if (!isRateLimitDisabled()) {
    const otpLimitResult = await limit([
      otpLayer(
        "otp-gen-min:password-reset",
        tenantId,
        normalizedEmail,
        1,
        1 / 60
      ),
      otpLayer(
        "otp-gen-hour:password-reset",
        tenantId,
        normalizedEmail,
        5,
        5 / 3600
      ),
      otpLayer(
        "otp-gen-day:password-reset",
        tenantId,
        normalizedEmail,
        10,
        10 / 86400
      ),
    ]);

    if (!otpLimitResult.allowed) {
      // Log throttle event, return same generic success — no enumeration.
      console.warn(
        JSON.stringify({
          signal: "otp_generation_throttled",
          scope: tenantId,
          eventType: "password_reset",
          // Do NOT log the email — it is PII
        })
      );
      return; // identical response as the success path
    }
  }

  // After the answer: looking the user up and sending the email take time that
  // would show whether there is an account.
  inBackground("password_reset_code", () =>
    sendResetCode(tenantId, normalizedEmail, ipAddress ?? null)
  );
}

async function sendResetCode(
  tenantId: string,
  email: string,
  ipAddress: string | null
): Promise<void> {
  const user = await findUser(tenantId, email);
  if (!user || !user.isVerified) return;

  // Sent before it is stored: if that fails, the earlier code keeps working.
  const { rawOtp, otpHash } = generateOtp();
  await sendCounted(tenantId, "existing", (appName) =>
    sendOtpEmail(email, rawOtp, "password_reset", appName)
  );
  await withTenant(tenantId, async (client: PoolClient) => {
    const tenantDb = drizzle(client, { schema });
    await tenantDb
      .update(schema.otpTokens)
      .set({ usedAt: new Date() })
      .where(
        and(
          eq(schema.otpTokens.userId, user.id),
          eq(schema.otpTokens.tenantId, tenantId),
          eq(schema.otpTokens.type, "password_reset"),
          isNull(schema.otpTokens.usedAt)
        )
      );
    await tenantDb.insert(schema.otpTokens).values({
      tenantId,
      userId: user.id,
      tokenHash: otpHash,
      type: "password_reset",
      expiresAt: new Date(Date.now() + 10 * 60 * 1000),
    });
    await tenantDb.insert(schema.riskLogs).values({
      tenantId,
      userId: user.id,
      eventType: "password_reset_requested",
      mfaTriggered: false,
      ipAddress,
    });
  });
}

//ResetPassword
export interface UserResetPasswordInput {
  tenantId: string;
  email: string;
  otp: string;
  newPassword: string;
  ipAddress?: string;
}
export async function userResetPassword(
  input: UserResetPasswordInput
): Promise<void> {
  const { tenantId, email, newPassword, ipAddress, otp } = input;

  const isPwned = await isPasswordPwned(newPassword);
  if (isPwned) {
    throw new ValidationError(
      "This password has been found in a known data breach. Please choose a different one."
    );
  }

  const user = await findUser(tenantId, email);
  if (!user) throw codeRefused();
  const codeId = await checkEmailedCode({
    tenantId,
    userId: user.id,
    type: "password_reset",
    code: otp,
  });
  const passwordHash = await hashPassword(newPassword);

  await withTenant(tenantId, async (client: PoolClient) => {
    const tenantDb = drizzle(client, { schema });
    // First, because it locks the user: a sign-in that is being finished right
    // now either waits and is refused, or its session is revoked below.
    await tenantDb
      .update(schema.users)
      .set({ passwordHash, updatedAt: new Date() })
      .where(
        and(eq(schema.users.id, user.id), eq(schema.users.tenantId, tenantId))
      );
    if (!(await consumeToken(codeId, tenantDb))) throw codeRefused();

    await tenantDb
      .update(schema.otpTokens)
      .set({ usedAt: new Date() })
      .where(
        and(
          eq(schema.otpTokens.userId, user.id),
          eq(schema.otpTokens.tenantId, tenantId),
          eq(schema.otpTokens.type, "password_reset"),
          isNull(schema.otpTokens.usedAt)
        )
      );
    // Sign-ins with the old password that still wait for their second step.
    const account = { tenantId, userId: user.id };
    await cancelOpenSteps(tenantDb, account);
    await endSessions(tenantDb, account);

    await tenantDb.insert(schema.riskLogs).values({
      tenantId,
      userId: user.id,
      mfaTriggered: false,
      ipAddress: ipAddress ?? null,
      eventType: "password_reset_completed",
    });
    await emitEvent(tenantDb, account, "user.password_changed", {});
  });
  await resetAccountLimits({ tenantId, userId: user.id });
  await resetLoginLimits({ to: tenantId, email });
}
