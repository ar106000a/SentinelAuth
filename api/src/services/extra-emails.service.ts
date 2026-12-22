/**
 * extra-emails.service.ts
 *
 * Charges Pro apps for the emails over their limit that they agreed to pay
 * for. A finished month goes on the subscription's next bill, so there is one
 * payment a month. When the subscription is due to end there is no next bill,
 * so what is owed is charged straight away.
 *
 * Paddle drops charges waiting on the next bill when a subscription is
 * cancelled, and restores them if the cancellation is undone. They are
 * therefore added only in the last day before the renewal; until then they
 * stay owed here, and a cancellation can still charge them.
 *
 * Paddle has no idempotency key. The emails are therefore marked as charged
 * before the request, and given back only when Paddle clearly refused it. If
 * the answer is lost, the tenant might not be charged, but never twice.
 */
import { and, eq, gt, gte, isNotNull, isNull, lt, or, sql } from "drizzle-orm";
import { adminDb } from "../db";
import { tenants, tenantUsage } from "../db/schema";
import { env } from "../config/env";
import { paddleConfigured, usageMonth } from "./billing.service";
import { paddleRequest, PaddleRefusedError } from "./paddle.service";

const HOUR_MS = 60 * 60 * 1000;
const RETRY_MS = HOUR_MS;
const BEFORE_RENEWAL_MS = 24 * HOUR_MS;
/** Paddle takes no payment under $0.70, so a single $0.50 is let go. */
const MIN_THOUSANDS_ALONE = 2;

export async function chargeExtraEmails(now = new Date()): Promise<number> {
  if (!paddleConfigured()) return 0;
  const owed = sql<number>`${tenantUsage.extraEmails} - ${tenantUsage.extraEmailsCharged}`;
  const rows = await adminDb
    .select({
      usage: tenantUsage,
      subscriptionId: tenants.paddleSubscriptionId,
      planEndsAt: tenants.planEndsAt,
    })
    .from(tenantUsage)
    .innerJoin(tenants, eq(tenants.id, tenantUsage.tenantId))
    .where(
      and(
        gte(owed, 1000),
        // Paddle refuses extra charges while a payment is overdue.
        eq(tenants.paddleStatus, "active"),
        or(
          and(
            isNull(tenants.planEndsAt),
            lt(tenantUsage.month, usageMonth(now)),
            gt(tenants.planRenewsAt, now),
            lt(
              tenants.planRenewsAt,
              new Date(now.getTime() + BEFORE_RENEWAL_MS)
            )
          ),
          and(
            isNotNull(tenants.planEndsAt),
            gte(owed, MIN_THOUSANDS_ALONE * 1000)
          )
        ),
        or(
          isNull(tenantUsage.extraChargeTriedAt),
          lt(tenantUsage.extraChargeTriedAt, new Date(now.getTime() - RETRY_MS))
        )
      )
    );

  let charged = 0;
  for (const { usage, subscriptionId, planEndsAt } of rows) {
    const before = usage.extraEmailsCharged;
    const thousands = Math.floor((usage.extraEmails - before) / 1000);
    const thisRow = and(
      eq(tenantUsage.tenantId, usage.tenantId),
      eq(tenantUsage.month, usage.month)
    );
    const [claimed] = await adminDb
      .update(tenantUsage)
      .set({
        extraEmailsCharged: before + thousands * 1000,
        extraChargeTriedAt: now,
      })
      .where(and(thisRow, eq(tenantUsage.extraEmailsCharged, before)))
      .returning({ id: tenantUsage.tenantId });
    if (!claimed) continue;
    try {
      await paddleRequest(`/subscriptions/${subscriptionId}/charge`, {
        effective_from: planEndsAt ? "immediately" : "next_billing_period",
        items: [
          { price_id: env.PADDLE_EXTRA_EMAILS_PRICE_ID, quantity: thousands },
        ],
      });
      charged++;
    } catch (err) {
      const refused = err instanceof PaddleRefusedError;
      if (refused) {
        await adminDb
          .update(tenantUsage)
          .set({ extraEmailsCharged: before })
          .where(thisRow);
      }
      console.error(
        JSON.stringify({
          signal: refused
            ? "extra_emails_charge_refused"
            : "extra_emails_charge_unknown",
          tenantId: usage.tenantId,
          month: usage.month,
          thousands,
          error: refused ? err.paddleCode : String(err),
        })
      );
    }
  }
  return charged;
}
