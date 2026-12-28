/**
 * The colours that charts and lib/risk.ts need as values. They point to the
 * variables in app/globals.css, so they follow the theme without a re-render.
 */
export const RISK_GRADIENT = {
  low: "var(--color-risk-low)",
  mid: "var(--color-risk-mid)",
  high: "var(--color-risk-high)",
} as const;

/** Chart-only neutrals. */
export const CHART_NEUTRAL = {
  /** Bars without a risk meaning. Clear on white and on black alike. */
  bar: "#8b92a0",
  grid: "var(--color-border)",
  axisText: "var(--color-text-secondary)",
  tooltipBg: "var(--color-surface-raised)",
  tooltipBorder: "var(--color-border-strong)",
} as const;
