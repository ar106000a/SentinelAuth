import type { ReactNode } from "react";
import { cn } from "@/lib/cn";
import { riskColor, riskTier } from "@/lib/risk";

export interface RiskBadgeProps {
  /** Risk score in the model's native [0, 1] range, e.g. from `risk_logs.score` or an /infer response. */
  score: number;
  /** Show the numeric score next to the dot. Off by default for dense table cells. */
  showValue?: boolean;
  /** "lg" matches the other figures on a metric card. */
  size?: "sm" | "lg";
  className?: string;
}

/**
 * Renders risk as a dot positioned continuously on the signature gradient,
 * never as a discrete "Low / Medium / High" badge — two attempts scored
 * 0.49 and 0.51 should look like neighbors, not like they landed in
 * different buckets. The tier word exists only for screen readers and
 * filter UIs, never as the visible label.
 */
export function RiskBadge({
  score,
  showValue = true,
  size = "sm",
  className,
}: RiskBadgeProps) {
  const color = riskColor(score);
  const tier = riskTier(score);

  return (
    <span
      className={cn("inline-flex items-center gap-1.5", className)}
      role="img"
      aria-label={`Risk score ${score.toFixed(2)}, ${tier}`}
    >
      <span
        className="h-2 w-2 shrink-0 rounded-[var(--radius-full)]"
        style={{ backgroundColor: color, boxShadow: `0 0 6px 0 ${color}` }}
        aria-hidden="true"
      />
      {showValue && (
        <span
          className={
            size === "lg"
              ? undefined
              : "text-data text-xs text-[var(--color-text-secondary)]"
          }
        >
          {score.toFixed(2)}
        </span>
      )}
    </span>
  );
}

/** A score in a table: a short bar that fills with the risk, and the number. */
export function RiskScore({ score }: { score: number }) {
  return (
    <span
      className="inline-flex items-baseline gap-2 tabular-nums"
      role="img"
      aria-label={`Risk score ${score.toFixed(2)}, ${riskTier(score)}`}
    >
      <span
        className="h-1 w-9 shrink-0 self-center overflow-hidden rounded-full bg-[var(--color-surface-raised)]"
        aria-hidden="true"
      >
        <span
          className="block h-full rounded-full"
          style={{
            // A low score still shows as a dot, not as "no score".
            width: `${Math.max(score * 100, 8)}%`,
            backgroundColor: riskColor(score),
          }}
        />
      </span>
      {score.toFixed(2)}
    </span>
  );
}

const BADGE_STYLES = {
  neutral:
    "bg-[var(--color-surface-raised)] text-[var(--color-text-secondary)]",
  success: "bg-[var(--color-success)]/12 text-[var(--color-success)]",
  warning: "bg-[var(--color-warning)]/12 text-[var(--color-warning)]",
  danger: "bg-[var(--color-danger)]/12 text-[var(--color-danger)]",
};

/** A state in one word, such as "On" or "Frozen". Not for risk: see above. */
export function Badge({
  variant = "neutral",
  className,
  children,
}: {
  variant?: keyof typeof BADGE_STYLES;
  className?: string;
  children: ReactNode;
}) {
  return (
    <span
      className={cn(
        "inline-flex min-h-[1.375rem] shrink-0 items-center rounded-[var(--radius-sm)] px-2 align-middle text-xs font-medium",
        BADGE_STYLES[variant],
        className
      )}
    >
      {children}
    </span>
  );
}
