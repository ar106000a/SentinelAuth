"use client";

import { usePathname } from "next/navigation";
import { useNavigation } from "@/lib/navigation";
import type { PlanSummary } from "@/lib/api";
import {
  FOUNDING_USD_PER_MONTH,
  PRICING,
  PRO_TIMES_FREE,
  usd,
} from "@/lib/pricing";

const PAGE = "/app/usage";

/** What Pro offers a free app, at the foot of the menu. */
export function PlanCard({
  plan,
  onNavigate,
}: {
  plan: PlanSummary;
  onNavigate?: () => void;
}) {
  const pathname = usePathname();
  const { navigate } = useNavigation();
  // The usage page shows the full offer.
  if (plan.id !== "free" || pathname === PAGE) return null;

  const live = plan.phase === "live";
  const price = plan.foundingOffer
    ? FOUNDING_USD_PER_MONTH
    : PRICING.PRO_USD_PER_MONTH;

  return (
    <div className="m-3 rounded-[var(--radius-md)] border border-[var(--color-border-strong)] bg-[var(--color-surface-raised)] p-4">
      <p className="text-sm font-medium text-[var(--color-text-primary)]">
        {live ? "Upgrade to Pro" : "Pro is free in the beta"}
      </p>
      <p className="text-caption mt-1">
        {live
          ? `${PRO_TIMES_FREE} times the users and emails, and sign-in on your own domain, for ${usd(price)} a month.`
          : plan.foundingOffer
            ? `Use every Pro feature now. Later it is ${usd(price)} a month for you, not ${usd(PRICING.PRO_USD_PER_MONTH)}.`
            : "Your own auth domain and cookie sessions are open to you now."}
      </p>
      <a
        href={PAGE}
        onClick={(e) => {
          if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
          e.preventDefault();
          onNavigate?.();
          navigate(PAGE);
        }}
        className="mt-3 flex h-9 items-center justify-center rounded-[var(--radius-sm)] bg-[var(--color-text-primary)] text-sm font-medium text-[var(--color-base)] transition-colors hover:bg-[var(--color-primary-hover)]"
      >
        {live ? "See Pro" : "See what you get"}
      </a>
    </div>
  );
}
