/**
 * paddle.service.ts
 *
 * Pro subscriptions through Paddle Billing (API version 1). The dashboard
 * asks for a transaction created here, so the price, the founding discount
 * and the tenant it pays for are never chosen by the browser. Paddle's
 * webhooks then turn the plan on and off.
 */
import crypto from "crypto";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { adminDb } from "../db";
import { riskLogs, tenants } from "../db/schema";
import { env } from "../config/env";
import {
  AppError,
  AuthenticationError,
  ConflictError,
  NotFoundError,
  ValidationError,
} from "../utils/error";
import {
  isEnforced,
  isLivePaddleStatus,
  paddleConfigured,
} from "./billing.service";

const TIMEOUT_MS = 10_000;
/** How old a webhook may be. Replays are harmless (see applyEvent). */
const SIGNATURE_TOLERANCE_MS = 5 * 60 * 1000;

/** Paddle answered with a refusal, so the request certainly had no effect. */
export class PaddleRefusedError extends AppError {
  constructor(readonly paddleCode: string) {
    super(
      "Couldn't reach the payment provider. Try again in a minute.",
      502,
      "PAYMENT_PROVIDER_ERROR"
    );
  }
}

export async function paddleRequest<T>(
  path: string,
  body: unknown
): Promise<T> {
  const base = env.PADDLE_API_KEY!.startsWith("pdl_sdbx_")
    ? "https://sandbox-api.paddle.com"
    : "https://api.paddle.com";
  let detail: string;
  let refused: string | null = null;
  try {
    const res = await fetch(`${base}${path}`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${env.PADDLE_API_KEY}`,
        "Content-Type": "application/json",
        "Paddle-Version": "1",
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const json = (await res.json()) as {
      data?: T;
      error?: { code?: string };
    };
    if (res.ok && json.data) return json.data;
    detail = `${res.status} ${json.error?.code ?? ""}`;
    if (res.status >= 400 && res.status < 500) {
      refused = json.error?.code ?? String(res.status);
    }
  } catch (err) {
    detail = err instanceof Error ? err.message : String(err);
  }
  console.error(
    JSON.stringify({ signal: "paddle_request_failed", path, detail })
  );
  if (refused) throw new PaddleRefusedError(refused);
  throw new AppError(
    "Couldn't reach the payment provider. Try again in a minute.",
    502,
    "PAYMENT_PROVIDER_ERROR"
  );
}

async function loadTenant(tenantId: string) {
  if (!paddleConfigured()) {
    throw new AppError(
      "Online payments aren't available yet.",
      503,
      "PAYMENTS_NOT_CONFIGURED"
    );
  }
  const [tenant] = await adminDb
    .select()
    .from(tenants)
    .where(eq(tenants.id, tenantId))
    .limit(1);
  if (!tenant) throw new NotFoundError("Tenant");
  return tenant;
}

/** Creates the transaction the dashboard opens in Paddle's checkout. */
export async function createProCheckout(
  tenantId: string
): Promise<{ transactionId: string }> {
  const tenant = await loadTenant(tenantId);
  if (!isEnforced(tenant)) {
    throw new ConflictError(
      "Pro can't be bought yet: every feature is still free for your app.",
      "BETA_STILL_FREE"
    );
  }
  if (tenant.plan !== "free") {
    throw new ConflictError(
      "This app is already on a paid plan.",
      "ALREADY_PRO"
    );
  }
  const discounted = tenant.founding && !tenant.foundingDiscountUsedAt;
  const transaction = await paddleRequest<{ id: string }>("/transactions", {
    items: [{ price_id: env.PADDLE_PRO_PRICE_ID, quantity: 1 }],
    custom_data: { tenant_id: tenant.id },
    ...(tenant.paddleCustomerId
      ? { customer_id: tenant.paddleCustomerId }
      : {}),
    ...(discounted ? { discount_id: env.PADDLE_FOUNDING_DISCOUNT_ID } : {}),
  });
  return { transactionId: transaction.id };
}

/** A short-lived link to Paddle's page for cards, invoices and cancelling. */
export async function createPortalLink(
  tenantId: string
): Promise<{ url: string }> {
  const tenant = await loadTenant(tenantId);
  if (!tenant.paddleCustomerId || !tenant.paddleSubscriptionId) {
    throw new NotFoundError("Subscription");
  }
  const session = await paddleRequest<{
    urls: { general: { overview: string } };
  }>(`/customers/${tenant.paddleCustomerId}/portal-sessions`, {
    subscription_ids: [tenant.paddleSubscriptionId],
  });
  return { url: session.urls.general.overview };
}

/** Throws unless the raw body was signed by Paddle with our secret. */
export function verifyPaddleSignature(
  rawBody: string,
  header: string | undefined,
  now = Date.now()
): void {
  const parts = (header ?? "").split(";").map((p) => p.trim().split("="));
  const ts = parts.find(([k]) => k === "ts")?.[1];
  // Two h1 values are sent while the secret is being rotated.
  const signatures = parts.filter(([k]) => k === "h1").map(([, v]) => v ?? "");
  const fresh =
    ts !== undefined &&
    /^\d+$/.test(ts) &&
    Math.abs(now - Number(ts) * 1000) <= SIGNATURE_TOLERANCE_MS;
  if (fresh && env.PADDLE_WEBHOOK_SECRET) {
    const expected = crypto
      .createHmac("sha256", env.PADDLE_WEBHOOK_SECRET)
      .update(`${ts}:${rawBody}`)
      .digest();
    const valid = signatures.some((s) => {
      const given = Buffer.from(s, "hex");
      return (
        given.length === expected.length &&
        crypto.timingSafeEqual(given, expected)
      );
    });
    if (valid) return;
  }
  throw new AuthenticationError("Invalid signature", "INVALID_SIGNATURE");
}

const eventSchema = z.object({
  event_type: z.string(),
  occurred_at: z.iso.datetime({ offset: true }),
  data: z.unknown(),
});

const subscriptionSchema = z.object({
  id: z.string(),
  status: z.string(),
  customer_id: z.string(),
  custom_data: z.record(z.string(), z.unknown()).nullish(),
  items: z.array(z.object({ price: z.object({ id: z.string() }) })),
  next_billed_at: z.string().nullish(),
  scheduled_change: z
    .object({ action: z.string(), effective_at: z.string() })
    .nullish(),
});

/**
 * Applies one verified webhook. Paddle may repeat events and send them out
 * of order, so an event older than the last one applied is ignored, and
 * applying the same one twice changes nothing.
 */
export async function applyPaddleEvent(payload: unknown): Promise<void> {
  const event = eventSchema.safeParse(payload);
  if (!event.success) throw new ValidationError("Not a Paddle event");
  if (!event.data.event_type.startsWith("subscription.")) return;
  const parsed = subscriptionSchema.safeParse(event.data.data);
  if (!parsed.success) throw new ValidationError("Not a Paddle subscription");
  const sub = parsed.data;
  if (!sub.items.some((i) => i.price.id === env.PADDLE_PRO_PRICE_ID)) return;

  const claimed = z.uuid().safeParse(sub.custom_data?.tenant_id);
  const occurredAt = new Date(event.data.occurred_at);
  const live = isLivePaddleStatus(sub.status);

  await adminDb.transaction(async (tx) => {
    const [tenant] = await tx
      .select()
      .from(tenants)
      .where(
        claimed.success
          ? eq(tenants.id, claimed.data)
          : eq(tenants.paddleSubscriptionId, sub.id)
      )
      .limit(1)
      .for("update");
    if (!tenant) {
      console.error(
        JSON.stringify({
          signal: "paddle_subscription_without_tenant",
          subscriptionId: sub.id,
        })
      );
      return;
    }

    if (tenant.paddleSubscriptionId === sub.id) {
      if (tenant.paddleEventAt && occurredAt < tenant.paddleEventAt) return;
    } else if (isLivePaddleStatus(tenant.paddleStatus)) {
      // Another subscription is running. One that ended doesn't matter; a
      // second live one means the tenant is paying twice.
      if (live) {
        console.error(
          JSON.stringify({
            signal: "paddle_duplicate_subscription",
            tenantId: tenant.id,
            subscriptionId: sub.id,
          })
        );
      }
      return;
    } else if (tenant.paddleEventAt && occurredAt < tenant.paddleEventAt) {
      // A late event from a subscription before the last one that ended.
      return;
    }

    // A plan given by the operator outlives a cancelled subscription, and a
    // Custom plan is never replaced by Pro.
    const keepManual =
      tenant.planSource === "manual" && (!live || tenant.plan === "custom");
    const plan = keepManual ? tenant.plan : live ? "pro" : "free";
    const ending =
      live && sub.scheduled_change?.action !== "resume"
        ? (sub.scheduled_change ?? null)
        : null;
    await tx
      .update(tenants)
      .set({
        plan,
        planSource: keepManual ? "manual" : live ? "paddle" : null,
        paddleCustomerId: sub.customer_id,
        paddleSubscriptionId: sub.id,
        paddleStatus: sub.status,
        paddleEventAt: occurredAt,
        planRenewsAt:
          live && sub.next_billed_at ? new Date(sub.next_billed_at) : null,
        planEndsAt: ending ? new Date(ending.effective_at) : null,
        // Agreed for this subscription only; a new one starts with it off.
        ...(live ? {} : { extraEmailsCapUsd: null }),
        // The discount is for the first 12 months of Pro, once.
        ...(live && tenant.founding && !tenant.foundingDiscountUsedAt
          ? { foundingDiscountUsedAt: occurredAt }
          : {}),
        updatedAt: new Date(),
      })
      .where(eq(tenants.id, tenant.id));

    if (plan !== tenant.plan) {
      await tx.insert(riskLogs).values({
        tenantId: tenant.id,
        userId: null,
        eventType: "plan_changed",
        mfaTriggered: false,
        features: { from: tenant.plan, to: plan },
      });
    }
  });
}
