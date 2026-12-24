import { and, eq, isNull } from "drizzle-orm";
import {
  checkEmailedCode,
  codeRefused,
  consumeToken,
} from "../lib/otp-attempts";
import { resetLoginLimits } from "../lib/account-limits";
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
import { sendOtpEmail } from "./email.service";
import { isPasswordPwned } from "./hibp.service";
import { emailNotVerified } from "./signup-code.service";
import { resendTenantCode } from "./tenant.service";
import { limit, otpLayer, isRateLimitDisabled } from "../lib/rate-limiter";

export interface TenantLoginInput {
  adminEmail: string;
  password: string;
}

export interface TenantloginOutput {
  rawToken: string;
  tenantId: string;
  tenantName: string;
}

export async function loginTenant(
  input: TenantLoginInput
): Promise<TenantloginOutput> {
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

  const rawToken = randomBytes(32).toString("hex");
  const tokenHash = sha256(rawToken);
  const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
  await adminDb.transaction(async (tx) => {
    // Checking the password takes a moment. If it was reset meanwhile, this
    // login is refused; a reset that comes later waits, and ends the session.
    const [unchanged] = await tx
      .select({ id: tenants.id })
      .from(tenants)
      .where(
        and(
          eq(tenants.id, tenant.id),
          eq(tenants.passwordHash, tenant.passwordHash)
        )
      )
      .limit(1)
      .for("share");
    if (!unchanged) throw new AuthenticationError("Invalid email or password.");
    await tx.insert(tenantSessions).values({
      tenantId: tenant.id,
      tokenHash,
      expiresAt,
    });
  });

  return {
    rawToken,
    tenantId: tenant.id,
    tenantName: tenant.name,
  };
}

export async function logoutTenant(rawToken: string): Promise<void> {
  const tokenHash = sha256(rawToken);
  await adminDb
    .delete(tenantSessions)
    .where(eq(tenantSessions.tokenHash, tokenHash));
}
export interface SessionValidationResult {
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
    })
    .from(tenants)
    .where(eq(tenants.id, session.tenantId))
    .limit(1);
  // console.log("Tenant from DB:", JSON.stringify(tenant)); // add this for debugging

  if (!tenant) {
    throw new AuthenticationError("Tenant not found");
  }

  return {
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
  await sendOtpEmail(adminEmail, rawOtp, "password_reset");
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
    // Invalidate all dashboard sessions — password changed
    await tx
      .delete(tenantSessions)
      .where(eq(tenantSessions.tenantId, tenant.id));
    await tx.insert(riskLogs).values({
      tenantId: tenant.id,
      userId: null,
      eventType: "tenant_password_reset",
      mfaTriggered: false,
      ipAddress: ipAddress ?? null,
    });
  });
  await resetLoginLimits({ to: "dashboard", email: adminEmail });
}
