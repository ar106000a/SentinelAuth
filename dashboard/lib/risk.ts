/**
 * Single source of truth for mapping a risk score (0.0–1.0) onto the
 * product's signature gradient (risk-low → risk-mid → risk-high).
 *
 * Deliberately continuous, not bucketed: a score of 0.42 and a score of
 * 0.58 should look like neighbors, not like two different traffic-light
 * states. Any component that needs to color something by risk score
 * (the badge dot today, a chart or table cell later) should import this
 * instead of re-deriving its own color logic.
 */

import { RISK_GRADIENT } from "@/lib/tokens";

/** Clamp a risk score into [0, 1] — inference can, in theory, hand back an edge value. */
function clamp01(score: number) {
  return Math.min(1, Math.max(0, score));
}

/**
 * Returns a CSS colour for a risk score, mixed from the two nearest gradient
 * colours (low→mid for the bottom half, mid→high for the top half). The mixing
 * is left to the browser, so the result follows the theme.
 */
export function riskColor(score: number): string {
  const s = clamp01(score);
  const [from, to] =
    s <= 0.5
      ? [RISK_GRADIENT.low, RISK_GRADIENT.mid]
      : [RISK_GRADIENT.mid, RISK_GRADIENT.high];
  const t = s <= 0.5 ? s / 0.5 : (s - 0.5) / 0.5;

  return `color-mix(in srgb, ${to} ${(t * 100).toFixed(1)}%, ${from})`;
}

export type RiskTier = "low" | "elevated" | "high";

/**
 * A coarse tier label for places that need words, not just color — e.g.
 * screen-reader text, filter dropdowns, audit log entries. The dot's
 * actual position on the gradient stays continuous; this is only ever
 * supplementary text.
 */
export function riskTier(score: number): RiskTier {
  const s = clamp01(score);
  if (s < 0.34) return "low";
  if (s < 0.67) return "elevated";
  return "high";
}
