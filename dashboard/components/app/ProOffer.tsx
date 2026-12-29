import type { ReactNode } from "react";
import Link from "next/link";
import { Check } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { buttonVariants } from "@/components/ui/Button";
import { PlanBadge } from "@/components/app/PlanBadge";
import type { BillingOverview } from "@/lib/api";
import {
  FOUNDING_USD_PER_MONTH,
  PRICING,
  PRO_TIMES_FREE,
  usd,
} from "@/lib/pricing";

const n = (value: number) => value.toLocaleString("en-US");

const FREE_FEATURES = [
  `${n(PRICING.FREE_MONTHLY_USERS)} active users a month`,
  `${n(PRICING.FREE_MONTHLY_EMAILS)} emails a month`,
  "Risk check on every sign-in",
  "Two-factor and Google sign-in",
  "Audit log and analytics",
];

const PRO_FEATURES: { title: string; why: string }[] = [
  {
    title: `${n(PRICING.PRO_MONTHLY_USERS)} active users and ${n(PRICING.PRO_MONTHLY_EMAILS)} emails a month`,
    why: `${PRO_TIMES_FREE} times Free: room for a busy month.`,
  },
  {
    title: "Your own auth domain",
    why: "Sign-in runs on auth.yourapp.com instead of ours.",
  },
  {
    title: "HttpOnly cookie sessions for any framework",
    why: "Scripts on your pages can\u2019t read the refresh token.",
  },
  {
    title: "Extra emails when you need them",
    why: `${usd(PRICING.EXTRA_EMAILS_USD_PER_THOUSAND)} per 1,000, off until you turn it on, up to a maximum you set.`,
  },
  { title: "Email support", why: "Write to us and get an answer." },
];

function Feature({ title, why }: { title: string; why?: string }) {
  return (
    <li className="flex gap-2.5">
      <Check
        aria-hidden="true"
        className="mt-1 h-4 w-4 shrink-0 text-[var(--color-text-primary)]"
      />
      <span className="text-body text-[var(--color-text-primary)]">
        {title}
        {why && <span className="text-caption block">{why}</span>}
      </span>
    </li>
  );
}

/** Free next to Pro, for an app on the Free plan. */
export function ProOffer({
  billing,
  freeUntil,
  upgrade,
}: {
  billing: BillingOverview;
  /** The day the beta ends for this app, once there is one. */
  freeUntil: string | null;
  /** The button that buys Pro; only shown once plans are live. */
  upgrade: ReactNode;
}) {
  const live = billing.phase === "live";
  const founding = billing.foundingOffer;

  return (
    <section aria-labelledby="plans-title" className="space-y-4 pt-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 id="plans-title" className="text-display-md">
          {live ? "Get more from Pro" : "You have Pro for free right now"}
        </h2>
        <Link
          href="/pricing"
          className="text-caption underline underline-offset-4 hover:text-[var(--color-text-primary)]"
        >
          Compare all plans
        </Link>
      </div>

      <div className="grid gap-4 lg:grid-cols-[2fr_3fr]">
        <Card className="order-2 flex flex-col p-6 lg:order-1">
          <div className="flex items-center justify-between gap-3">
            <h3 className="text-display-md">Free</h3>
            <PlanBadge>{live ? "Your plan" : "After the beta"}</PlanBadge>
          </div>
          <p className="mt-4">
            <span className="text-display-lg">$0</span>
            <span className="text-caption mt-1 block">
              for as long as you like
            </span>
          </p>
          <ul className="mt-6 space-y-3">
            {FREE_FEATURES.map((title) => (
              <Feature key={title} title={title} />
            ))}
          </ul>
        </Card>

        <Card className="order-1 flex flex-col border-[var(--color-text-secondary)] bg-[var(--color-surface-raised)] p-6 lg:order-2">
          <div className="flex items-center justify-between gap-3">
            <h3 className="text-display-md">Pro</h3>
            {founding ? (
              <PlanBadge solid>
                Founding price: {PRICING.FOUNDING_DISCOUNT_PERCENT}% off
              </PlanBadge>
            ) : (
              !live && <PlanBadge solid>Free in the beta</PlanBadge>
            )}
          </div>
          <p className="mt-4">
            {founding && (
              <s className="text-display-md mr-2 text-[var(--color-text-secondary)]">
                <span className="sr-only">Usual price </span>
                {usd(PRICING.PRO_USD_PER_MONTH)}
              </s>
            )}
            <span className="text-display-lg">
              {usd(
                founding ? FOUNDING_USD_PER_MONTH : PRICING.PRO_USD_PER_MONTH
              )}
            </span>
            <span className="text-caption mt-1 block">
              {founding
                ? `a month for your first ${PRICING.FOUNDING_MONTHS} months of Pro, then ${usd(PRICING.PRO_USD_PER_MONTH)}. Your app is one of the first ${PRICING.FOUNDING_APPS}, so this applies by itself.`
                : "a month. Cancel at any time."}
            </span>
          </p>
          <p className="text-caption mt-6">Everything in Free, and:</p>
          <ul className="mt-3 flex-1 space-y-3">
            {PRO_FEATURES.map((f) => (
              <Feature key={f.title} {...f} />
            ))}
          </ul>
          <div className="mt-8 flex flex-wrap items-center gap-x-4 gap-y-2">
            {live ? (
              upgrade
            ) : (
              <>
                <Link
                  href="/app/settings#custom-domain"
                  className={buttonVariants()}
                >
                  Set up your auth domain
                </Link>
                <span className="text-caption">
                  {freeUntil ? `Free until ${freeUntil}.` : "Free in the beta."}{" "}
                  No card needed.
                </span>
              </>
            )}
          </div>
        </Card>
      </div>
    </section>
  );
}
