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

/** What Pro offers a free app, in two lines at the foot of the menu. */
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
    <div className="mt-2 border-t border-[var(--color-border)] px-2 pt-3 text-[0.8125rem] leading-5">
      <p className="font-medium text-[var(--color-text-primary)]">
        {live ? "Upgrade to Pro" : "Pro is free in the beta"}
      </p>
      <p className="text-[var(--color-text-secondary)]">
        {live
          ? `${PRO_TIMES_FREE} times the room, ${usd(price)} a month. `
          : plan.foundingOffer
            ? `Later ${usd(price)} a month for you, not ${usd(PRICING.PRO_USD_PER_MONTH)}. `
            : ""}
        <a
          href={PAGE}
          onClick={(e) => {
            if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
            e.preventDefault();
            onNavigate?.();
            navigate(PAGE);
          }}
          className="whitespace-nowrap py-1 text-[var(--color-text-primary)] underline underline-offset-[3px]"
        >
          {live ? "See Pro" : "See what you get"}
        </a>
      </p>
    </div>
  );
}
