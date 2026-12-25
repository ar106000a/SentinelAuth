/* eslint-disable no-console -- command-line script: output is the interface */
/**
 * Creates a ready-to-use demo for local runs and the viva:
 *
 *   - a verified tenant ("Ledgerline Demo") you can sign in to on the dashboard
 *   - its API key, written to reference-app/.env.local (if that file is absent)
 *   - a verified end user for the Ledgerline reference app
 *
 * It goes through the real registration and email-verification services
 * (only the emailed code is replaced with a known one), so the data is
 * exactly what the product would create. Safe to re-run: existing demo
 * accounts are left alone and their sign-in details are not reprinted.
 *
 * Usage: pnpm --filter @sentinelauth/api db:seed-demo
 */
import crypto from "crypto";
import fs from "fs";
import path from "path";
import { and, eq, isNull } from "drizzle-orm";
import { env } from "../config/env";
import { adminDb, adminPool, pool } from "../db";
import { otpTokens, tenants, users } from "../db/schema";
import { redis } from "../lib/redis";
import { registerTenant, verifyTenantEmail } from "../services/tenant.service";
import { registerUser, verifyUserEmail } from "../services/user.service";
import { hashOtp } from "../utils/crypto";

const TENANT_NAME = "Ledgerline Demo";
const TENANT_EMAIL = "admin@ledgerline.test";
const USER_EMAIL = "demo@ledgerline.test";
const REPO_ROOT = path.resolve(__dirname, "../../..");
const REFERENCE_ENV = path.join(REPO_ROOT, "reference-app", ".env.local");
const CREDENTIALS_FILE = path.join(REPO_ROOT, ".demo-credentials");

const password = () => `Demo-${crypto.randomBytes(6).toString("hex")}-Pass!`;
const knownOtp = () => String(crypto.randomInt(100000, 1000000));

async function replaceLatestOtp(where: ReturnType<typeof and>, otp: string) {
  const [token] = await adminDb
    .select({ id: otpTokens.id })
    .from(otpTokens)
    .where(where)
    .orderBy(otpTokens.createdAt)
    .limit(1);
  if (!token) throw new Error("Verification code was not created");
  await adminDb
    .update(otpTokens)
    .set({ tokenHash: hashOtp(otp) })
    .where(eq(otpTokens.id, token.id));
}

async function main() {
  const lines: string[] = [];
  const apiUrl = process.env.SEED_API_URL ?? `http://localhost:${env.PORT}`;

  // ── Tenant ────────────────────────────────────────────────────────────────
  let [tenant] = await adminDb
    .select()
    .from(tenants)
    .where(eq(tenants.adminEmail, TENANT_EMAIL));
  let secretKey: string | undefined;
  let publishableKey: string | null = null;
  let publicKey: string | undefined;
  if (!tenant) {
    const tenantPassword = password();
    await registerTenant({
      name: TENANT_NAME,
      adminEmail: TENANT_EMAIL,
      password: tenantPassword,
    });
    [tenant] = await adminDb
      .select()
      .from(tenants)
      .where(eq(tenants.adminEmail, TENANT_EMAIL));
    const otp = knownOtp();
    await replaceLatestOtp(
      and(
        eq(otpTokens.tenantId, tenant.id),
        isNull(otpTokens.userId),
        eq(otpTokens.type, "email_verification")
      ),
      otp
    );
    ({ secretKey, publishableKey, publicKey } = await verifyTenantEmail({
      adminEmail: TENANT_EMAIL,
      otp,
    }));
    lines.push(
      "Dashboard (tenant admin)",
      `  email:    ${TENANT_EMAIL}`,
      `  password: ${tenantPassword}`,
      `  Publishable key (browser code):  ${publishableKey}`,
      `  Secret key (servers only):       ${secretKey}`,
      "  Public key (verify access tokens on your backend):",
      ...String(publicKey)
        .trim()
        .split("\n")
        .map((l) => `    ${l}`),
      ""
    );
    console.log(`✓ Created tenant "${TENANT_NAME}"`);
  } else {
    console.log(
      `• Tenant ${TENANT_EMAIL} already exists (sign-in details were shown when it was created)`
    );
  }

  // ── End user ──────────────────────────────────────────────────────────────
  const [existingUser] = await adminDb
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.tenantId, tenant.id), eq(users.email, USER_EMAIL)));
  if (!existingUser) {
    const userPassword = password();
    await registerUser({
      tenantId: tenant.id,
      email: USER_EMAIL,
      password: userPassword,
    });
    const [user] = await adminDb
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.tenantId, tenant.id), eq(users.email, USER_EMAIL)));
    const otp = knownOtp();
    await replaceLatestOtp(
      and(
        eq(otpTokens.userId, user.id),
        eq(otpTokens.type, "email_verification")
      ),
      otp
    );
    await verifyUserEmail({ tenantId: tenant.id, email: USER_EMAIL, otp });
    lines.push(
      "Ledgerline reference app (end user)",
      `  email:    ${USER_EMAIL}`,
      `  password: ${userPassword}`,
      ""
    );
    console.log(`✓ Created end user ${USER_EMAIL}`);
  } else {
    console.log(`• End user ${USER_EMAIL} already exists`);
  }

  // ── Reference app config ──────────────────────────────────────────────────
  if (publishableKey) {
    if (fs.existsSync(REFERENCE_ENV)) {
      console.log(
        `• ${path.relative(REPO_ROOT, REFERENCE_ENV)} exists; not changed. Use the publishable key below.`
      );
    } else {
      fs.writeFileSync(
        REFERENCE_ENV,
        `NEXT_PUBLIC_SENTINEL_API_URL=${apiUrl}\nNEXT_PUBLIC_SENTINEL_PUBLISHABLE_KEY=${publishableKey}\n`,
        { mode: 0o600 }
      );
      console.log(`✓ Wrote ${path.relative(REPO_ROOT, REFERENCE_ENV)}`);
    }
  }

  if (lines.length > 0) {
    const text = [
      `SentinelAuth demo accounts (local only, created ${new Date().toISOString()})`,
      "",
      ...lines,
    ].join("\n");
    fs.appendFileSync(CREDENTIALS_FILE, text + "\n", { mode: 0o600 });
    console.log(
      `\n${text}\nSaved to ${path.relative(REPO_ROOT, CREDENTIALS_FILE)} (gitignored).`
    );
  }
}

main()
  .then(() => 0)
  .catch((err) => {
    console.error(
      "✗ Demo seed failed:",
      err instanceof Error ? err.message : err
    );
    return 1;
  })
  .then(async (code) => {
    await Promise.allSettled([adminPool.end(), pool.end(), redis.quit()]);
    process.exit(code);
  });
