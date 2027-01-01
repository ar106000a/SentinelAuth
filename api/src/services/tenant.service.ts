import { adminDb } from "../db";
import { otpTokens, tenants, type Tenant } from "../db/schema";
import { and, eq, isNull } from "drizzle-orm";
import {
  checkEmailedCode,
  codeRefused,
  consumeToken,
} from "../lib/otp-attempts";
import {
  hashPassword,
  generateRSAKeyPair,
  generateSecretKey,
  generateOtp,
  encryptPrivateKey,
  verifyPassword,
} from "../utils/crypto";
import {
  assertPasswordAllowed,
  NEW_CODE_SENT,
  SIGNUP_CODE_MS,
  takeSignupCode,
  waitForCode,
} from "./signup-code.service";
import { ConflictError } from "../utils/error";
import { sendOtpEmail } from "./email.service";
import { startTenantPlan } from "./billing.service";
import { assertOwnBotCheck } from "./bot-check.service";

export interface RegisterTenantInput {
  name: string;
  adminEmail: string;
  password: string;
  /** The form's answer to the bot check. */
  botCheckToken?: string;
}
export interface RegisterTenantOutput {
  message: string;
}
const MIN_PASSWORD_LENGTH = 12;
/** /tenants/* has no tenant ID to scope code limits to. */
const CODE_SCOPE = "tenant-admin";

export async function registerTenant(
  input: RegisterTenantInput
): Promise<RegisterTenantOutput> {
  const { name, adminEmail, password } = input;

  const [existing] = await adminDb
    .select()
    .from(tenants)
    .where(eq(tenants.adminEmail, adminEmail))
    .limit(1);

  // A new code for an account that passed the bot check when it was created.
  if (existing && !existing.isVerified) {
    return { message: await resendTenantCode(existing, password) };
  }
  await assertOwnBotCheck(input.botCheckToken);
  if (existing) {
    throw new ConflictError(
      "An account with this email address already exists"
    );
  }

  await assertPasswordAllowed(password, MIN_PASSWORD_LENGTH);
  // Counts towards the limit on new codes, but never holds back the first.
  await takeSignupCode(CODE_SCOPE, adminEmail);

  const passwordHash = await hashPassword(password);
  const { secretKeyHash } = generateSecretKey();

  const [created] = await adminDb
    .insert(tenants)
    .values({
      name,
      adminEmail,
      passwordHash,
      publicKey: "dummy public key",
      secretKeyHash,
      isVerified: false,
      settings: { riskThreshold: 0.7, failOpen: true },
    })
    .onConflictDoNothing({ target: tenants.adminEmail })
    .returning({ id: tenants.id });
  // The same person clicked twice: the other request created the account.
  if (!created) return registerTenant(input);

  await issueTenantCode(created.id, adminEmail);

  return {
    message:
      "Registration successful. Check your email for a verification code.",
  };
}

/**
 * Emails a new sign-up code, which then replaces any unused one. If sending
 * fails, the earlier code keeps working.
 */
async function issueTenantCode(
  tenantId: string,
  adminEmail: string
): Promise<void> {
  const { rawOtp, otpHash } = generateOtp();
  // Not inside the transaction: that would hold one of a few connections for
  // as long as the email provider takes.
  await sendOtpEmail(adminEmail, rawOtp, "email_verification", null);
  await adminDb.transaction(async (tx) => {
    await tx
      .update(otpTokens)
      .set({ usedAt: new Date() })
      .where(
        and(
          eq(otpTokens.tenantId, tenantId),
          isNull(otpTokens.userId),
          eq(otpTokens.type, "email_verification"),
          isNull(otpTokens.usedAt)
        )
      );
    await tx.insert(otpTokens).values({
      tenantId,
      tokenHash: otpHash,
      type: "email_verification",
      expiresAt: new Date(Date.now() + SIGNUP_CODE_MS),
    });
  });
}

/**
 * Sends a new code for a customer whose email was never confirmed, and
 * returns what to tell them. See signup-code.service.ts for the rules.
 */
export async function resendTenantCode(
  tenant: Pick<Tenant, "id" | "adminEmail" | "passwordHash">,
  password: string
): Promise<string> {
  await assertPasswordAllowed(password, MIN_PASSWORD_LENGTH);

  if (!(await verifyPassword(tenant.passwordHash, password))) {
    // Two people may be claiming this email, so the stored password can no
    // longer be trusted, not even by a client that sends the code alone.
    await adminDb
      .update(tenants)
      // The column can't be null; no password matches an empty hash.
      .set({ passwordHash: "", updatedAt: new Date() })
      // The owner may have confirmed it in the meantime.
      .where(and(eq(tenants.id, tenant.id), eq(tenants.isVerified, false)));
  }

  const wait = await takeSignupCode(CODE_SCOPE, tenant.adminEmail);
  if (wait > 0) return waitForCode(wait);

  await issueTenantCode(tenant.id, tenant.adminEmail);
  return NEW_CODE_SENT;
}

export interface VerifyEmailInput {
  adminEmail: string;
  otp: string;
  /**
   * The password and company name typed at this sign-up or sign-in. They
   * become the account's, replacing those from an earlier attempt.
   */
  password?: string;
  name?: string;
}

export interface VerifyEmailOutput {
  tenantId: string;
  publicKey: string;
  publishableKey: string;
  secretKey: string;
}
export async function verifyTenantEmail(
  input: VerifyEmailInput
): Promise<VerifyEmailOutput> {
  const { adminEmail, otp, password, name } = input;

  //checking if tenant exists
  const [tenant] = await adminDb
    .select()
    .from(tenants)
    .where(eq(tenants.adminEmail, adminEmail))
    .limit(1);

  if (!tenant || tenant.isVerified) throw codeRefused();

  const codeId = await checkEmailedCode({
    tenantId: tenant.id,
    userId: null,
    type: "email_verification",
    code: otp,
  });

  // Only now, so that what is said about the password goes to the owner of
  // the email. A refused password doesn't use the code up.
  let passwordHash = tenant.passwordHash;
  if (
    password !== undefined &&
    !(await verifyPassword(passwordHash, password))
  ) {
    await assertPasswordAllowed(password, MIN_PASSWORD_LENGTH);
    passwordHash = await hashPassword(password);
  }
  if (!(await consumeToken(codeId))) throw codeRefused();

  const { publicKey, privateKey } = await generateRSAKeyPair();
  const { rawSecret, secretKeyHash } = generateSecretKey();

  const privateKeyEncrypted = encryptPrivateKey(privateKey);
  const [{ publishableKey }] = await adminDb
    .update(tenants)
    .set({
      isVerified: true,
      ...(password !== undefined && { passwordHash }),
      ...(name !== undefined && { name }),
      publicKey,
      secretKeyHash,
      privateKeyEncrypted,
      updatedAt: new Date(),
    })
    .where(eq(tenants.id, tenant.id))
    .returning({ publishableKey: tenants.publishableKey });
  await startTenantPlan(tenant.id);

  //public key is meant to be public here because it is used only to confirm that one specific JWT is signed by you.
  return {
    tenantId: tenant.id,
    publicKey,
    publishableKey,
    secretKey: rawSecret,
  };
}
