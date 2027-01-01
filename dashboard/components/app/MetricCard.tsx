import type { ReactNode } from "react";

export interface MetricCardProps {
  label: string;
  value: ReactNode;
  hint?: string;
}

/** One figure. Goes in a <MetricRow>, which draws the lines between them. */
export function MetricCard({ label, value, hint }: MetricCardProps) {
  return (
    <div className="bg-[var(--color-surface)] px-5 py-4 max-sm:px-4 max-sm:py-3">
      <dt className="text-caption">{label}</dt>
      <dd className="mt-0.5">
        <span className="block font-display text-[1.625rem] font-semibold leading-8 tracking-[-0.02em] text-[var(--color-text-primary)] tabular-nums max-sm:text-[1.375rem]">
          {value}
        </span>
        {hint && <span className="text-caption block">{hint}</span>}
      </dd>
    </div>
  );
}

/**
 * Figures side by side, two on a phone. They share one card with the chart
 * they sum up, so the lines are gaps that show the border colour.
 */
export function MetricRow({ children }: { children: ReactNode }) {
  return (
    <dl className="grid grid-cols-2 gap-px border-b border-[var(--color-border)] bg-[var(--color-border)] lg:auto-cols-fr lg:grid-flow-col lg:grid-cols-none max-lg:[&>:last-child:nth-child(odd)]:col-span-2">
      {children}
    </dl>
  );
}
