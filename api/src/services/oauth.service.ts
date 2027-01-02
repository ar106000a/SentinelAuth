/**
 * Sign in with Google for tenants' end users.
 *
 *   1. start:    the app's browser navigates to /oauth/google/start with the
 *                tenant's publishable key, its return URL and a PKCE
 *                challenge of its own. We keep state, Google's PKCE verifier
 *                and a nonce in Redis (10 min) and redirect to Google.
 *   2. callback: Google returns to the API. We verify the ID token, find or
 *                create the user, and send the browser back to the app with
 *                a one-time code (60 s, single use). No tokens in URLs.
 *   3. exchange: the SDK posts that code plus its PKCE verifier through the
 *                normal /api middleware; the login then completes exactly
 *                like a password login: risk check, MFA, session, transport.
 */
import { createHash, randomBytes } from "crypto";
import { and, eq, gt, or } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import type { PoolClient } from "pg";
import { adminDb } from "../db";
import { assertAppIsOn } from "./account-status";
import { withTenant } from "../db/with-tenant";
import * as schema from "../db/schema/index";
import { tenants } from "../db/schema";
import { env } from "../config/env";
import { redis } from "../lib/redis";
import { PUBLISHABLE_KEY_PREFIX } from "../lib/api-keys";
import {
  buildGoogleAuthUrl,
  exchangeGoogleCode,
  type GoogleCredentials,
  type GoogleProfile,
} from "../lib/google-oauth";
import { decryptPrivateKey, timingSafeEqual } from "../utils/crypto";
import {
  AuthenticationError,
  NotFoundError,
  ValidationError,
} from "../utils/error";
import { completeLogin, type LoginOutput } from "./auth.service";
import { getAppSiteKey } from "./bot-check.service";
import { sendGoogleLinkedEmail } from "./email.service";
import { jwksUrl } from "./key-rotation.service";
import {
  assertSignupsOpen,
  sendCounted,
  SignupsPausedError,
} from "./metering.service";
import { emitEvent } from "./webhook-events.service";

export const GOOGLE_PROVIDER = "google";
const STATE_TTL_SECONDS = 10 * 60;
const APP_CODE_TTL_SECONDS = 60;
const stateKey = (state: string) => `oauth:state:${state}`;
const appCodeKey = (code: string) =>
  `oauth:code:${createHash("sha256").update(code).digest("hex")}`;

/** Error codes the app receives as ?sentinel_error=… */
export type OAuthErrorCode =
  | "access_denied"
  | "google_not_enabled"
  | "google_failed"
  | "email_not_verified"
  | "account_exists"
  | "signups_paused";

interface StoredState {
  tenantId: string;
  returnUrl: string;
  appCodeChallenge: string;
  googleVerifier: string;
  nonce: string;
  clientId: string;
}

interface StoredAppCode {
  tenantId: string;
  userId: string;
  appCodeChallenge: string;
}

function base64url(buf: Buffer): string {
  return buf.toString("base64url");
}

function s256(verifier: string): string {
  return base64url(createHash("sha256").update(verifier).digest());
}

// ── Credentials ─────────────────────────────────────────────────────────────

interface TenantGoogleConfig {
  googleEnabled: boolean;
  googleClientId: string | null;
  googleClientSecretEncrypted: string | null;
}

/**
 * The tenant's own Google client if it has one, otherwise SentinelAuth's
 * shared client (when this deployment configures one). Null: not available.
 */
export function resolveGoogleCredentials(
  tenant: TenantGoogleConfig
): GoogleCredentials | null {
  if (tenant.googleClientId && tenant.googleClientSecretEncrypted) {
    return {
      clientId: tenant.googleClientId,
      clientSecret: decryptPrivateKey(tenant.googleClientSecretEncrypted),
    };
  }
  if (env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET) {
    return {
      clientId: env.GOOGLE_CLIENT_ID,
      clientSecret: env.GOOGLE_CLIENT_SECRET,
    };
  }
  return null;
}

export function isGoogleAvailable(tenant: TenantGoogleConfig): boolean {
  if (!tenant.googleEnabled) return false;
  if (tenant.googleClientId && tenant.googleClientSecretEncrypted) return true;
  return Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);
}

// ── Return URL ──────────────────────────────────────────────────────────────

/**
 * The app page Google sign-in returns to. Must be http(s), carry no
 * credentials, and sit on one of the tenant's allowed origins (outside
 * production, an empty list allows any origin, like the API's Origin check).
 */
export function isAllowedReturnUrl(
  returnUrl: string,
  allowedOrigins: string[]
): boolean {
  let url: URL;
  try {
    url = new URL(returnUrl);
  } catch {
    return false;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return false;
  if (url.username || url.password) return false;
  if (allowedOrigins.length === 0) return env.NODE_ENV !== "production";
  return allowedOrigins.includes(url.origin.toLowerCase());
}

function withParams(returnUrl: string, params: Record<string, string>): string {
  const url = new URL(returnUrl);
  url.hash = "";
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  return url.toString();
}

export function errorRedirect(returnUrl: string, code: OAuthErrorCode): string {
  return withParams(returnUrl, { sentinel_error: code });
}

// ── 1. Start ────────────────────────────────────────────────────────────────

export async function startGoogleSignIn(input: {
  publishableKey: string | undefined;
  returnUrl: string | undefined;
  codeChallenge: string | undefined;
}): Promise<string> {
  const { publishableKey, returnUrl, codeChallenge } = input;
  if (!publishableKey?.startsWith(PUBLISHABLE_KEY_PREFIX)) {
    throw new ValidationError(
      "publishable_key is required (your pk_… key from the dashboard)."
    );
  }
  if (!returnUrl) {
    throw new ValidationError("redirect_uri is required.");
  }
  if (!codeChallenge || !/^[A-Za-z0-9_-]{43}$/.test(codeChallenge)) {
    throw new ValidationError("code_challenge must be an S256 PKCE challenge.");
  }

  const now = new Date();
  const [tenant] = await adminDb
    .select({
      id: tenants.id,
      isVerified: tenants.isVerified,
      settings: tenants.settings,
      googleEnabled: tenants.googleEnabled,
      googleClientId: tenants.googleClientId,
      googleClientSecretEncrypted: tenants.googleClientSecretEncrypted,
      suspendedAt: tenants.suspendedAt,
      closedAt: tenants.closedAt,
    })
    .from(tenants)
    .where(
      or(
        eq(tenants.publishableKey, publishableKey),
        and(
          eq(tenants.previousPublishableKey, publishableKey),
          gt(tenants.previousPublishableKeyExpiresAt, now)
        )
      )
    )
    .limit(1);
  if (!tenant || !tenant.isVerified) {
    throw new AuthenticationError("Invalid API key");
  }
  assertAppIsOn(tenant);

  // Only once the return URL is known good may we send the browser there.
  const allowedOrigins =
    (tenant.settings as { allowedOrigins?: string[] } | null)?.allowedOrigins ??
    [];
  if (!isAllowedReturnUrl(returnUrl, allowedOrigins)) {
    throw new ValidationError(
      "redirect_uri must be on one of this app's allowed origins (Dashboard → Settings)."
    );
  }

  const credentials = tenant.googleEnabled
    ? resolveGoogleCredentials(tenant)
    : null;
  if (!credentials) {
    return errorRedirect(returnUrl, "google_not_enabled");
  }

  const state = base64url(randomBytes(32));
  const googleVerifier = base64url(randomBytes(32));
  const nonce = base64url(randomBytes(16));
  const stored: StoredState = {
    tenantId: tenant.id,
    returnUrl,
    appCodeChallenge: codeChallenge,
    googleVerifier,
    nonce,
    clientId: credentials.clientId,
  };
  await redis.set(
    stateKey(state),
    JSON.stringify(stored),
    "EX",
    STATE_TTL_SECONDS
  );

  return buildGoogleAuthUrl({
    clientId: credentials.clientId,
    state,
    codeChallenge: s256(googleVerifier),
    nonce,
  });
}

// ── 2. Callback ─────────────────────────────────────────────────────────────

/** Gmail, or a Google Workspace account (the "hd" claim): Google owns the address. */
function googleOwnsEmail(profile: GoogleProfile): boolean {
  return profile.email.endsWith("@gmail.com") || Boolean(profile.hostedDomain);
}

export async function handleGoogleCallback(input: {
  state: string | undefined;
  code: string | undefined;
  error: string | undefined;
  ipAddress: string | null;
  userAgent: string | null;
}): Promise<string> {
  if (!input.state) {
    throw new ValidationError("Missing state.");
  }
  // GETDEL: a state works once, so a replayed callback fails.
  const raw = await redis.getdel(stateKey(input.state));
  if (!raw) {
    throw new ValidationError(
      "This Google sign-in link has expired. Go back to the app and try again."
    );
  }
  const state = JSON.parse(raw) as StoredState;
  const back = (code: OAuthErrorCode) => errorRedirect(state.returnUrl, code);

  if (input.error || !input.code) {
    return back("access_denied");
  }

  const [tenant] = await adminDb
    .select({
      name: tenants.name,
      googleEnabled: tenants.googleEnabled,
      googleClientId: tenants.googleClientId,
      googleClientSecretEncrypted: tenants.googleClientSecretEncrypted,
    })
    .from(tenants)
    .where(eq(tenants.id, state.tenantId))
    .limit(1);
  const credentials =
    tenant && tenant.googleEnabled ? resolveGoogleCredentials(tenant) : null;
  // The client must be the one the flow started with (settings may change
  // in between).
  if (!tenant || !credentials || credentials.clientId !== state.clientId) {
    return back("google_not_enabled");
  }

  let profile: GoogleProfile;
  try {
    profile = await exchangeGoogleCode({
      credentials,
      code: input.code,
      codeVerifier: state.googleVerifier,
      nonce: state.nonce,
    });
  } catch (err) {
    console.error(
      JSON.stringify({
        signal: "google_oauth_failed",
        tenantId: state.tenantId,
        error: err instanceof Error ? err.message : String(err),
      })
    );
    await logOAuthEvent(state.tenantId, null, "oauth_failed", input, {
      reason: "google_exchange_failed",
    });
    return back("google_failed");
  }

  if (!profile.emailVerified) {
    await logOAuthEvent(state.tenantId, null, "oauth_failed", input, {
      reason: "email_not_verified",
    });
    return back("email_not_verified");
  }

  let outcome: ResolveOutcome;
  try {
    outcome = await resolveGoogleUser(state.tenantId, profile, input);
  } catch (err) {
    if (err instanceof SignupsPausedError) return back("signups_paused");
    throw err;
  }
  if (outcome.kind === "refused") {
    return back("account_exists");
  }
  if (outcome.linked) {
    try {
      await sendCounted(state.tenantId, "existing", () =>
        sendGoogleLinkedEmail(profile.email, tenant.name)
      );
    } catch (err) {
      // The link stands; a missed notice must not break the sign-in.
      console.error(
        JSON.stringify({
          signal: "google_linked_email_failed",
          tenantId: state.tenantId,
          error: err instanceof Error ? err.message : String(err),
        })
      );
    }
  }

  const appCode = base64url(randomBytes(32));
  const stored: StoredAppCode = {
    tenantId: state.tenantId,
    userId: outcome.userId,
    appCodeChallenge: state.appCodeChallenge,
  };
  await redis.set(
    appCodeKey(appCode),
    JSON.stringify(stored),
    "EX",
    APP_CODE_TTL_SECONDS
  );
  return withParams(state.returnUrl, { sentinel_code: appCode });
}

type ResolveOutcome =
  | { kind: "user"; userId: string; linked: boolean }
  | { kind: "refused" };

/**
 * Finds the user for a Google account, linking or creating as needed:
 *   - already linked (by Google's subject id): that user;
 *   - same email exists and Google owns the address (Gmail / Workspace):
 *     link it. If that account never verified its email, whoever set its
 *     password never proved the address, so the password is removed and its
 *     sessions revoked (blocks "pre-hijacking");
 *   - same email exists but Google doesn't own the address: refuse (the user
 *     signs in with their password instead);
 *   - otherwise: a new, verified user without a password.
 */
async function resolveGoogleUser(
  tenantId: string,
  profile: GoogleProfile,
  meta: { ipAddress: string | null; userAgent: string | null }
): Promise<ResolveOutcome> {
  return withTenant(tenantId, async (client: PoolClient) => {
    const db = drizzle(client, { schema });
    const now = new Date();

    const [identity] = await db
      .select({
        id: schema.userIdentities.id,
        userId: schema.userIdentities.userId,
      })
      .from(schema.userIdentities)
      .where(
        and(
          eq(schema.userIdentities.tenantId, tenantId),
          eq(schema.userIdentities.provider, GOOGLE_PROVIDER),
          eq(schema.userIdentities.subject, profile.subject)
        )
      )
      .limit(1);
    if (identity) {
      await db
        .update(schema.userIdentities)
        .set({ lastUsedAt: now })
        .where(eq(schema.userIdentities.id, identity.id));
      return { kind: "user", userId: identity.userId, linked: false };
    }

    const [existing] = await db
      .select({
        id: schema.users.id,
        isVerified: schema.users.isVerified,
      })
      .from(schema.users)
      .where(
        and(
          eq(schema.users.tenantId, tenantId),
          eq(schema.users.email, profile.email)
        )
      )
      .limit(1);

    if (existing) {
      if (!googleOwnsEmail(profile)) {
        await db.insert(schema.riskLogs).values({
          tenantId,
          userId: existing.id,
          eventType: "oauth_failed",
          mfaTriggered: false,
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
          features: {
            provider: GOOGLE_PROVIDER,
            reason: "link_needs_password",
          },
        });
        return { kind: "refused" };
      }

      const takeOver = !existing.isVerified;
      if (takeOver) {
        await db
          .update(schema.users)
          .set({ passwordHash: null, isVerified: true, updatedAt: now })
          .where(eq(schema.users.id, existing.id));
        await db
          .update(schema.sessions)
          .set({ isRevoked: true })
          .where(eq(schema.sessions.userId, existing.id));
      }
      await db.insert(schema.userIdentities).values({
        tenantId,
        userId: existing.id,
        provider: GOOGLE_PROVIDER,
        subject: profile.subject,
        email: profile.email,
        lastUsedAt: now,
      });
      await db.insert(schema.riskLogs).values({
        tenantId,
        userId: existing.id,
        eventType: "oauth_linked",
        mfaTriggered: false,
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
        features: {
          provider: GOOGLE_PROVIDER,
          removed_unverified_password: takeOver,
        },
      });
      if (takeOver) {
        await emitEvent(db, { tenantId, userId: existing.id }, "user.created", {
          email: profile.email,
          method: "google",
        });
      }
      return { kind: "user", userId: existing.id, linked: true };
    }

    await assertSignupsOpen(tenantId);
    const [created] = await db
      .insert(schema.users)
      .values({
        tenantId,
        email: profile.email,
        passwordHash: null,
        isVerified: true,
      })
      .returning({ id: schema.users.id });
    await db.insert(schema.userIdentities).values({
      tenantId,
      userId: created.id,
      provider: GOOGLE_PROVIDER,
      subject: profile.subject,
      email: profile.email,
      lastUsedAt: now,
    });
    await db.insert(schema.riskLogs).values({
      tenantId,
      userId: created.id,
      eventType: "user_registered",
      mfaTriggered: false,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      features: { auth_method: GOOGLE_PROVIDER },
    });
    await emitEvent(db, { tenantId, userId: created.id }, "user.created", {
      email: profile.email,
      method: "google",
    });
    return { kind: "user", userId: created.id, linked: false };
  });
}

async function logOAuthEvent(
  tenantId: string,
  userId: string | null,
  eventType: string,
  meta: { ipAddress: string | null; userAgent: string | null },
  features: Record<string, unknown>
): Promise<void> {
  await withTenant(tenantId, async (client: PoolClient) => {
    await drizzle(client, { schema })
      .insert(schema.riskLogs)
      .values({
        tenantId,
        userId,
        eventType,
        mfaTriggered: false,
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
        features: { provider: GOOGLE_PROVIDER, ...features },
      });
  });
}

// ── 3. Exchange ─────────────────────────────────────────────────────────────

export async function exchangeOAuthCode(input: {
  tenantId: string;
  code: string;
  codeVerifier: string;
  ipAddress: string | null;
  userAgent: string | null;
  fingerprint: string | null;
  traceId?: string;
  isMobileApp: boolean;
}): Promise<LoginOutput> {
  const invalid = () =>
    new AuthenticationError(
      "This sign-in has expired. Please try again.",
      "OAUTH_CODE_INVALID"
    );

  const raw = await redis.getdel(appCodeKey(input.code));
  if (!raw) throw invalid();
  const stored = JSON.parse(raw) as StoredAppCode;
  if (
    stored.tenantId !== input.tenantId ||
    !timingSafeEqual(s256(input.codeVerifier), stored.appCodeChallenge)
  ) {
    throw invalid();
  }

  const [tenant] = await adminDb
    .select({
      privateKeyEncrypted: tenants.privateKeyEncrypted,
      settings: tenants.settings,
    })
    .from(tenants)
    .where(eq(tenants.id, input.tenantId))
    .limit(1);
  if (!tenant || !tenant.privateKeyEncrypted) {
    throw new NotFoundError("Tenant");
  }

  const user = await withTenant(input.tenantId, async (client: PoolClient) => {
    const [found] = await drizzle(client, { schema })
      .select()
      .from(schema.users)
      .where(
        and(
          eq(schema.users.id, stored.userId),
          eq(schema.users.tenantId, input.tenantId)
        )
      )
      .limit(1);
    return found;
  });
  if (!user) throw invalid();

  return completeLogin({
    tenantId: input.tenantId,
    tenant,
    user,
    ipAddress: input.ipAddress,
    userAgent: input.userAgent,
    fingerprint: input.fingerprint,
    traceId: input.traceId,
    isMobileApp: input.isMobileApp,
    authMethod: "google",
  });
}

/** Whether "Continue with Google" should be offered for this tenant. */
export async function getSignInProviders(tenantId: string): Promise<{
  google: boolean;
  turnstileSiteKey: string | null;
  jwksUrl: string;
}> {
  const [tenant] = await adminDb
    .select({
      googleEnabled: tenants.googleEnabled,
      googleClientId: tenants.googleClientId,
      googleClientSecretEncrypted: tenants.googleClientSecretEncrypted,
    })
    .from(tenants)
    .where(eq(tenants.id, tenantId))
    .limit(1);
  return {
    google: tenant ? isGoogleAvailable(tenant) : false,
    turnstileSiteKey: await getAppSiteKey(tenantId),
    // For the set-up command: it only knows the publishable key.
    jwksUrl: jwksUrl(tenantId),
  };
}
