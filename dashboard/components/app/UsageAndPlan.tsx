"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Badge } from "@/components/ui/Badge";
import { Card } from "@/components/ui/Card";
import { Button, buttonVariants } from "@/components/ui/Button";
import { Meter } from "@/components/ui/Meter";
import { Panel } from "@/components/ui/Panel";
import { Notice } from "@/components/ui/Notice";
import { SettingRow } from "@/components/ui/SettingRow";
import { CardSkeleton, ListError } from "@/components/app/ListStates";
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
      <Notice tone="danger" role="alert">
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
      </Notice>
    );
  }
  if (billing.phase !== "live") return null;
  if (billing.plan !== "free" || nearest.share < 0.8) return null;
  return (
    <Notice tone="warning">
      You&apos;ve used {Math.floor(nearest.share * 100)}% of this month&apos;s{" "}
      {nearest.what}. At 100%, new sign-ups pause until{" "}
      {formatDate(billing.usage.resetsAt)}. Pro has {PRO_TIMES_FREE} times the
      room.
    </Notice>
  );
}

/** Before the plans are live, the meters are only a preview. */
function betaNote({ phase, limitsStartAt }: BillingOverview) {
  if (phase === "live") return null;
  return phase === "notice" && limitsStartAt
    ? `The free beta ends for your app on ${formatDate(limitsStartAt)}. Until then nothing is limited; from that day these limits apply.`
    : "SentinelAuth is free during the beta. Nothing is limited or charged yet; the limits here are for afterwards.";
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

  const open = useCallback(() => {
    load()
      .then(() => setLoadError(false))
      .catch(() => setLoadError(true));
  }, [load]);

  useEffect(() => {
    mounted.current = true;
    open();
    return () => {
      mounted.current = false;
    };
  }, [open]);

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
      <ListError
        title="Couldn't load your usage"
        description="Check your connection and try again."
        onRetry={open}
      />
    );
  }
  if (!billing) {
    return (
      <div className="space-y-6">
        <CardSkeleton className="h-36" />
        <CardSkeleton className="h-96" />
      </div>
    );
  }

  const { subscription } = billing;
  const note = betaNote(billing);

  return (
    <div className="space-y-6">
      <StatusNote billing={billing} />

      <Panel
        title="This month"
        hint={`Resets on ${formatDate(billing.usage.resetsAt)} (UTC).`}
      >
        <div className="grid gap-x-10 gap-y-5 pb-1 sm:auto-cols-fr sm:grid-flow-col">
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
        {note && (
          <p className="text-body mt-4 border-t border-[var(--color-border)] pt-3 text-[var(--color-text-secondary)]">
            {note}
          </p>
        )}
      </Panel>

      {billing.plan === "free" ? (
        <ProOffer
          billing={billing}
          freeUntil={
            billing.limitsStartAt ? formatDate(billing.limitsStartAt) : null
          }
          upgrade={
            billing.checkout ? (
              <Button
                disabled={busy || confirming}
                onClick={() => void upgrade()}
              >
                {confirming ? "Confirming payment…" : "Upgrade to Pro"}
              </Button>
            ) : (
              <a
                className={buttonVariants()}
                href={`mailto:${LEGAL.CONTACT_EMAIL}?subject=${encodeURIComponent("Upgrade to Pro")}`}
              >
                Email us to upgrade
              </a>
            )
          }
        />
      ) : (
        <Card>
          <SettingRow
            title={PLAN_NAMES[billing.plan]}
            badge={<Badge>Your plan</Badge>}
            description={
              billing.plan === "custom"
                ? "These limits were agreed for your app. Write to us to change them."
                : subscription?.endsAt
                  ? `Cancelled: Pro stays on until ${formatDate(subscription.endsAt)}, then your app moves to Free.`
                  : subscription?.status === "past_due"
                    ? "Your last payment failed. Update your card to keep Pro."
                    : subscription?.renewsAt
                      ? `Renews on ${formatDate(subscription.renewsAt)}.`
                      : "Pro is on for your app."
            }
          >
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
          </SettingRow>
          {billing.phase === "live" &&
            billing.plan === "pro" &&
            subscription && (
              <ExtraEmails billing={billing} onChange={setBilling} />
            )}
        </Card>
      )}
    </div>
  );
}
