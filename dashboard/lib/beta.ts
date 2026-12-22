import "server-only";
import { API_URL } from "@/lib/env";
import type { CheckoutConfig } from "@/lib/api";

export interface PricingStatus {
  /** beta: no end date yet. notice: date announced. live: beta is over. */
  phase: "beta" | "notice" | "live";
  betaEndsAt: Date | null;
  checkout: CheckoutConfig | null;
}

/** Follows the API's BETA_ENDS_AT switch. Unreachable API: treated as beta. */
export async function getPricingStatus(): Promise<PricingStatus> {
  try {
    const res = await fetch(`${API_URL}/pricing/status`, {
      next: { revalidate: 60 },
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) throw new Error(`status ${res.status}`);
    const { data } = (await res.json()) as {
      data: { betaEndsAt: string | null; checkout: CheckoutConfig | null };
    };
    const betaEndsAt = data.betaEndsAt ? new Date(data.betaEndsAt) : null;
    return {
      phase: !betaEndsAt ? "beta" : betaEndsAt > new Date() ? "notice" : "live",
      betaEndsAt,
      checkout: data.checkout,
    };
  } catch {
    return { phase: "beta", betaEndsAt: null, checkout: null };
  }
}
