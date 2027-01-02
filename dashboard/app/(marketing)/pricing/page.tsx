import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { Check } from "lucide-react";
import { buttonVariants } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { PlanBadge } from "@/components/app/PlanBadge";
import { cn } from "@/lib/cn";
import { getPricingStatus, type PricingStatus } from "@/lib/beta";
import { DASHBOARD_URL, DOCS_URL } from "@/lib/env";
import { LEGAL } from "@/lib/legal";
import { FOUNDING_USD_PER_MONTH, PRICING, usd } from "@/lib/pricing";
import { SITE } from "@/lib/site";

export const metadata: Metadata = {
  title: "Pricing · SentinelAuth",
  description: `Start free. Pro is ${usd(PRICING.PRO_USD_PER_MONTH)} a month, or run SentinelAuth on your own servers.`,
  alternates: { canonical: "/pricing" },
};

// The copy follows the API's BETA_ENDS_AT switch.
export const dynamic = "force-dynamic";

type Phase = PricingStatus["phase"];

const n = (value: number) => value.toLocaleString("en-US");

interface Plan {
  name: string;
  price: string;
  /** The usual price, struck through next to a lower one. */
  usualPrice?: string;
  badge?: string;
  period: string;
  summary: string;
  features: string[];
  cta: { label: string; href: string };
  highlighted?: boolean;
}

const plansFor = (phase: Phase, foundingOpen: boolean): Plan[] => [
  {
    name: "Free",
    price: "$0",
    period: "per month",
    summary: "For side projects and new apps.",
    features: [
      `${n(PRICING.FREE_MONTHLY_USERS)} monthly active users`,
      `${n(PRICING.FREE_MONTHLY_EMAILS)} emails a month`,
      "AI risk check on every sign-in",
      "Two-factor and emailed step-up codes",
      "Sign in with Google",
      "Audit log and analytics",
      "Community support on GitHub",
    ],
    cta: { label: "Start free", href: `${DASHBOARD_URL}/register` },
  },
  {
    name: "Pro",
    ...(foundingOpen
      ? {
          price: usd(FOUNDING_USD_PER_MONTH),
          usualPrice: usd(PRICING.PRO_USD_PER_MONTH),
          badge: `${PRICING.FOUNDING_DISCOUNT_PERCENT}% off for a year`,
          period: `per month for the first ${PRICING.FOUNDING_APPS} apps, once the beta ends`,
        }
      : {
          price: usd(PRICING.PRO_USD_PER_MONTH),
          badge: phase === "live" ? undefined : "Free in the beta",
          period:
            phase === "live" ? "per month" : "per month, once the beta ends",
        }),
    summary: "For apps with real users.",
    features: [
      `${n(PRICING.PRO_MONTHLY_USERS)} monthly active users`,
      `${n(PRICING.PRO_MONTHLY_EMAILS)} emails a month`,
      `Optional extra emails: ${usd(PRICING.EXTRA_EMAILS_USD_PER_THOUSAND)} per 1,000, with a maximum you set`,
      "Everything in Free",
      "Your own auth domain (auth.yourapp.com)",
      "HttpOnly cookie sessions for any framework",
      "Email support",
    ],
    cta: {
      label:
        phase === "live"
          ? "Start free, then upgrade"
          : foundingOpen
            ? "Claim a founding place"
            : "Start free in the beta",
      href: `${DASHBOARD_URL}/register`,
    },
    highlighted: true,
  },
  {
    name: "Custom",
    price: "Let\u2019s talk",
    period: "priced for your app",
    summary: "For companies that need more than Pro.",
    features: [
      "User and email limits agreed with you",
      "Everything in Pro",
      "Help with setup and migration",
      "Priority email support",
    ],
    cta: { label: "Contact us", href: "/contact" },
  },
  {
    name: "Self-hosted",
    price: "$0",
    period: "forever",
    summary: "The same code on your own servers.",
    features: [
      "No user or email limits from us",
      "Every feature included",
      "Your database, your email provider",
      "MIT licence",
      "Community support on GitHub",
    ],
    cta: { label: "View the source", href: SITE.GITHUB_URL },
  },
];

const terms = <Link href="/terms#fees">Terms</Link>;

/** The questions whose answers change when the beta ends. */
function phaseQuestions(phase: Phase, endDate: string | null): Question[] {
  if (phase === "live") {
    return [
      {
        q: "How do I upgrade?",
        a: "Start on Free, then open Usage in the dashboard. You can cancel there at any time, and Pro stays on until the month you paid for ends.",
      },
      {
        q: "Can I get a refund?",
        a: (
          <>
            Yes, within {LEGAL.REFUND_DAYS} days of a payment, apart from extra
            emails you already sent. See the{" "}
            <Link href="/refunds">Refund Policy</Link>.
          </>
        ),
      },
    ];
  }
  return [
    {
      q: "What do I pay today?",
      a: "Nothing. During the public beta every feature is open to every app, including the ones listed under Pro. There is no card to enter.",
    },
    {
      q: "When do paid plans start?",
      a: (
        <>
          {endDate ? `On ${endDate}. ` : "There is no date yet. "}
          We email every app at least 30 days before its limits start, and
          nothing is charged unless you choose a paid plan. That promise is in
          our {terms}.
        </>
      ),
    },
  ];
}

interface Question {
  q: string;
  a: ReactNode;
}

const questions: Question[] = [
  {
    q: "What happens at a limit?",
    a: `We email you at 80% and at 100%. At the limit, new sign-ups pause until the next month or an upgrade. Your existing users can still sign in; their emailed codes stop only at twice the email limit. Pro apps can turn on extra emails to keep going. None of this applies during the beta.`,
  },
  {
    q: "What is a monthly active user?",
    a: "Someone who signs in to your app at least once in a calendar month. Signing in ten times still counts as one, and users who don't sign in cost nothing.",
  },
  {
    q: "What counts as an email?",
    a: "Each message we send to your users: sign-up codes, sign-in codes and password resets. Codes from an authenticator app don't count, so turning on two-factor lowers your email use.",
  },
  {
    q: "Can I get a surprise bill?",
    a: `No. Pro is ${usd(PRICING.PRO_USD_PER_MONTH)} a month plus any sales tax. Extra emails are off unless you turn them on, and you choose the most they can cost in a month. We never charge for extra users.`,
  },
  {
    q: "How do extra emails work?",
    a: `On Pro, you can pay ${usd(PRICING.EXTRA_EMAILS_USD_PER_THOUSAND)} per 1,000 emails over the monthly limit. Turn them on in the dashboard and set a monthly maximum. They are added to your next bill, only full thousands are charged, and at your maximum they stop.`,
  },
  {
    q: "What does the risk check API cost?",
    a: (
      <>
        <Link href={`${DOCS_URL}/guides/risk-check/`}>The risk check API</Link>{" "}
        is free while it is in beta. We&apos;ll email you at least 30 days
        before that changes.
      </>
    ),
  },
  {
    q: "What if I need more than Pro?",
    a: (
      <>
        That&apos;s the Custom plan. <Link href="/contact">Tell us</Link> how
        many users and emails you expect and we&apos;ll agree limits and a
        price. You can also run SentinelAuth on your own servers.
      </>
    ),
  },
];

export default async function PricingPage() {
  const { phase, betaEndsAt, foundingOpen } = await getPricingStatus();
  const endDate =
    betaEndsAt?.toLocaleDateString("en-GB", {
      day: "numeric",
      month: "long",
      year: "numeric",
      timeZone: "UTC",
    }) ?? null;

  return (
    <div className="mx-auto max-w-6xl px-6 py-16">
      <header className="mx-auto max-w-2xl text-center">
        <h1 className="text-display-xl">
          {phase === "live"
            ? "Start free, upgrade when you grow"
            : "Free while we\u2019re in beta"}
        </h1>
        <p className="text-body mt-4 text-[var(--color-text-secondary)]">
          {phase === "live"
            ? "Every app gets the same risk checks. Pay only when you grow."
            : phase === "notice"
              ? `Every feature is open to every app until ${endDate}, at no cost. These are the prices from then on.`
              : "Every feature is open to every app today, at no cost. These are the prices for afterwards, so you can plan ahead."}
        </p>
      </header>

      <div className="mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {plansFor(phase, foundingOpen).map((plan) => (
          <Card
            key={plan.name}
            className={cn(
              "flex flex-col p-6",
              plan.highlighted &&
                "border-[var(--color-text-secondary)] bg-[var(--color-surface-raised)]"
            )}
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-display-md">{plan.name}</h2>
              {plan.badge && <PlanBadge solid>{plan.badge}</PlanBadge>}
            </div>
            <p className="text-caption mt-1">{plan.summary}</p>
            <p className="mt-6">
              <span className="text-display-xl">{plan.price}</span>
              {plan.usualPrice && (
                <s className="text-display-md ml-2 text-[var(--color-text-secondary)]">
                  <span className="sr-only">Usual price </span>
                  {plan.usualPrice}
                </s>
              )}
              <span className="text-caption mt-1 block">{plan.period}</span>
            </p>
            <ul className="text-body mt-6 flex-1 space-y-2.5 text-[var(--color-text-secondary)]">
              {plan.features.map((feature) => (
                <li key={feature} className="flex gap-2.5">
                  <Check
                    aria-hidden="true"
                    className="mt-1 h-4 w-4 shrink-0 text-[var(--color-text-primary)]"
                  />
                  {feature}
                </li>
              ))}
            </ul>
            <Link
              href={plan.cta.href}
              className={cn(
                buttonVariants({
                  variant: plan.highlighted ? "primary" : "secondary",
                }),
                "mt-8 w-full"
              )}
            >
              {plan.cta.label}
            </Link>
          </Card>
        ))}
      </div>

      {foundingOpen && (
        <section
          id="founding"
          aria-labelledby="founding-title"
          className="mt-4 scroll-mt-24 rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface)] p-6 md:p-8"
        >
          <h2 id="founding-title" className="text-display-md">
            Founding offer: {PRICING.FOUNDING_DISCOUNT_PERCENT}% off Pro for a
            year
          </h2>
          <p className="text-body mt-3 max-w-3xl text-[var(--color-text-secondary)]">
            The first {PRICING.FOUNDING_APPS} apps to sign up during the beta
            pay {usd(FOUNDING_USD_PER_MONTH)} a month instead of{" "}
            {usd(PRICING.PRO_USD_PER_MONTH)} for their first{" "}
            {PRICING.FOUNDING_MONTHS} months of Pro. There is no code to enter:
            we go by the order apps were created, and you don&apos;t have to
            take it up.
          </p>
        </section>
      )}

      <section aria-labelledby="questions-title" className="mt-20">
        <h2 id="questions-title" className="text-display-lg">
          Questions
        </h2>
        <dl className="mt-8 grid gap-x-10 gap-y-8 md:grid-cols-2">
          {[...phaseQuestions(phase, endDate), ...questions].map(({ q, a }) => (
            <div key={q}>
              <dt className="text-body font-medium text-[var(--color-text-primary)]">
                {q}
              </dt>
              <dd className="legal-prose mt-2">{a}</dd>
            </div>
          ))}
        </dl>
        <p className="legal-prose mt-10">
          Anything else? Write to{" "}
          <a href={`mailto:${LEGAL.CONTACT_EMAIL}`}>{LEGAL.CONTACT_EMAIL}</a>.
        </p>
      </section>
    </div>
  );
}
