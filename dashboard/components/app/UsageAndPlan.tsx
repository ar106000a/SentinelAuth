"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertTriangle, CalendarClock } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { Button, buttonVariants } from "@/components/ui/Button";
import { Skeleton } from "@/components/ui/Skeleton";
import {
  ApiError,
  createCheckout,
  createPortalLink,
  fetchBilling,
  type BillingOverview,
} from "@/lib/api";
import { LEGAL } from "@/lib/legal";
import { loadPaddle } from "@/lib/paddle";
import { PRO_TIMES_FREE } from "@/lib/pricing";
import { ProOffer } from "@/components/app/ProOffer";
import { ExtraEmails } from "@/components/app/ExtraEmails";
import { useToast } from "@/lib/toast";

const n = (value: number) => value.toLocaleString("en-US");

function formatDate(value: string) {
  return new Date(value).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

const errorText = (err: unknown) =>
  err instanceof ApiError ? err.message : "Something went wrong. Try again.";

export function Meter({
  label,
  used,
  limit,
}: {
  label: string;
  used: number;
  limit: number;
}) {
  const share = Math.min(used / limit, 1);
  const color =
    share >= 1
      ? "var(--color-danger)"
      : share >= 0.8
        ? "var(--color-risk-mid)"
        : "var(--color-text-primary)";
  return (
    <div>
      <div className="flex items-baseline justify-between gap-4">
        <span className="text-body text-[var(--color-text-primary)]">
          {label}
        </span>
        <span className="text-data text-[var(--color-text-secondary)]">
          {n(used)} of {n(limit)}
        </span>
      </div>
      <div
        role="meter"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={limit}
        aria-valuenow={Math.min(used, limit)}
        aria-valuetext={`${n(used)} of ${n(limit)}`}
        className="mt-2 h-1.5 overflow-hidden rounded-[var(--radius-full)] bg-[var(--color-surface-raised)]"
      >
        <div
          className="h-full rounded-[var(--radius-full)]"
          style={{ width: `${share * 100}%`, backgroundColor: color }}
        />
      </div>
    </div>
  );
}

/** The closest an app is to one of its monthly limits, from 0 to 1 or more. */
function nearestLimit({ usage, limits }: BillingOverview) {
  const emails = { share: usage.emails / limits.emails, what: "emails" };
  const people = {
    share: usage.activeUsers / limits.activeUsers,
    what: "active users",
  };
  return people.share > emails.share ? people : emails;
}

function StatusNote({ billing }: { billing: BillingOverview }) {
  const nearest = nearestLimit(billing);
  if (billing.signupsPaused) {
    return (
      <Card
        role="alert"
        className="flex gap-3 border-[var(--color-danger)] p-5"
      >
        <AlertTriangle
          aria-hidden="true"
          className="mt-0.5 h-4 w-4 shrink-0 text-[var(--color-danger)]"
        />
        <p className="text-body">
          New sign-ups are paused until {formatDate(billing.usage.resetsAt)}.
          Existing users can still sign in, and their codes keep going out up to{" "}
          {n(billing.limits.emailCeiling)} emails.
          {billing.plan === "free" &&
            " Upgrade to Pro below to reopen sign-ups now."}
          {billing.extraEmails.available &&
            billing.usage.activeUsers < billing.limits.activeUsers &&
            (billing.extraEmails.capUsd === null
              ? " Turn on extra emails below to reopen sign-ups now."
              : " Raise your extra emails maximum below to reopen sign-ups now.")}
        </p>
      </Card>
    );
  }
  if (billing.phase === "live") {
    if (billing.plan !== "free" || nearest.share < 0.8) return null;
    return (
      <Card className="flex gap-3 border-[var(--color-risk-mid)]/40 p-5">
        <AlertTriangle
          aria-hidden="true"
          className="mt-0.5 h-4 w-4 shrink-0 text-[var(--color-warning)]"
        />
        <p className="text-body">
          You&apos;ve used {Math.floor(nearest.share * 100)}% of this
          month&apos;s {nearest.what}. At 100%, new sign-ups pause until{" "}
          {formatDate(billing.usage.resetsAt)}. Pro has {PRO_TIMES_FREE} times
          the room.
        </p>
      </Card>
    );
  }
  return (
    <Card className="flex gap-3 p-5">
      <CalendarClock
        aria-hidden="true"
        className="mt-0.5 h-4 w-4 shrink-0 text-[var(--color-text-secondary)]"
      />
      <p className="text-body">
        {billing.phase === "notice" && billing.limitsStartAt
          ? `The free beta ends for your app on ${formatDate(billing.limitsStartAt)}. Until then nothing is limited; from that day these limits apply.`
          : "SentinelAuth is free during the beta. Nothing is limited or charged yet; the limits below are for afterwards."}
      </p>
    </Card>
  );
}

const PLAN_NAMES = {
  pro: "Pro plan",
  custom: "Custom plan",
} as const;

/** This month's usage against the plan's limits, and upgrading to Pro. */
export function UsageAndPlan() {
  const router = useRouter();
  const { toast } = useToast();
  const [billing, setBilling] = useState<BillingOverview | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const mounted = useRef(true);

  const load = useCallback(async () => {
    const next = await fetchBilling();
    if (mounted.current) setBilling(next);
    return next;
  }, []);

  useEffect(() => {
    mounted.current = true;
    load().catch(() => setLoadError(true));
    return () => {
      mounted.current = false;
    };
  }, [load]);

  // Paddle tells our API about the payment a few seconds after the checkout.
  const waitForPro = async () => {
    setConfirming(true);
    for (let i = 0; i < 20 && mounted.current; i++) {
      const next = await load().catch(() => null);
      if (next?.plan === "pro") {
        toast({ variant: "success", title: "Your app is on Pro" });
        // The menu and top bar show the plan too.
        router.refresh();
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 3000));
    }
    if (mounted.current) setConfirming(false);
  };

  const upgrade = async () => {
    if (!billing?.checkout) return;
    setBusy(true);
    try {
      const paddle = await loadPaddle(
        billing.checkout,
        () => void waitForPro()
      );
      const { transactionId } = await createCheckout();
      paddle.Checkout.open({ transactionId, settings: { theme: "dark" } });
    } catch (err) {
      toast({ variant: "danger", title: errorText(err) });
    } finally {
      setBusy(false);
    }
  };

  const manage = async () => {
    setBusy(true);
    try {
      window.location.assign((await createPortalLink()).url);
    } catch (err) {
      toast({ variant: "danger", title: errorText(err) });
      setBusy(false);
    }
  };

  if (loadError) {
    return (
      <Card className="p-6">
        <p className="text-caption">
          Couldn&apos;t load your usage. Reload the page to try again.
        </p>
      </Card>
    );
  }
  if (!billing) {
    return (
      <Card className="space-y-3 p-6">
        <Skeleton className="h-5 w-48" />
        <Skeleton className="h-4 w-80" />
      </Card>
    );
  }

  const { subscription } = billing;

  return (
    <div className="space-y-4">
      <StatusNote billing={billing} />

      <Card className="space-y-6 p-6">
        <div>
          <h2 className="text-body font-medium text-[var(--color-text-primary)]">
            This month
          </h2>
          <p className="text-caption mt-1">
            Resets on {formatDate(billing.usage.resetsAt)} (UTC).
          </p>
        </div>
        <div className="grid gap-6 sm:grid-cols-2 sm:gap-8">
          <Meter
            label="Emails to your users"
            used={billing.usage.emails}
            limit={billing.limits.emails}
          />
          <Meter
            label="Active users"
            used={billing.usage.activeUsers}
            limit={billing.limits.activeUsers}
          />
          {billing.usage.riskChecks > 0 && (
            <Meter
              label="Risk checks"
              used={billing.usage.riskChecks}
              limit={billing.limits.riskChecks}
            />
          )}
        </div>
      </Card>

      {billing.plan === "free" ? (
        <ProOffer
          billing={billing}
          freeUntil={
            billing.limitsStartAt ? formatDate(billing.limitsStartAt) : null
          }
          upgrade={
            billing.checkout ? (
              <Button
                size="lg"
                disabled={busy || confirming}
                onClick={() => void upgrade()}
              >
                {confirming ? "Confirming payment…" : "Upgrade to Pro"}
              </Button>
            ) : (
              <a
                className={buttonVariants({ size: "lg" })}
                href={`mailto:${LEGAL.CONTACT_EMAIL}?subject=${encodeURIComponent("Upgrade to Pro")}`}
              >
                Email us to upgrade
              </a>
            )
          }
        />
      ) : (
        <Card className="space-y-4 p-6">
          <div>
            <h2 className="text-body font-medium text-[var(--color-text-primary)]">
              {PLAN_NAMES[billing.plan]}
            </h2>
            <p className="text-caption mt-1">
              {billing.plan === "custom"
                ? "These limits were agreed for your app. Write to us to change them."
                : subscription?.endsAt
                  ? `Cancelled: Pro stays on until ${formatDate(subscription.endsAt)}, then your app moves to Free.`
                  : subscription?.status === "past_due"
                    ? "Your last payment failed. Update your card to keep Pro."
                    : subscription?.renewsAt
                      ? `Renews on ${formatDate(subscription.renewsAt)}.`
                      : "Pro is on for your app."}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {subscription && (
              <Button
                variant="secondary"
                disabled={busy}
                onClick={() => void manage()}
              >
                Manage subscription
              </Button>
            )}
            <Link
              href="/pricing"
              className={buttonVariants({ variant: "ghost" })}
            >
              Compare plans
            </Link>
          </div>
        </Card>
      )}

      {billing.phase === "live" && billing.plan === "pro" && subscription && (
        <ExtraEmails billing={billing} onChange={setBilling} />
      )}
    </div>
  );
}
