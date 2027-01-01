"use client";

import Link from "next/link";
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from "recharts";
import {
  chartGridProps,
  chartAxisProps,
  chartTooltipContentStyle,
  chartTooltipLabelStyle,
} from "@/lib/chart-theme";
import { riskColor } from "@/lib/risk";
import { CHART_NEUTRAL, RISK_GRADIENT } from "@/lib/tokens";
import { cn } from "@/lib/cn";
import type { AnalyticsOverview } from "@/lib/api";

const tooltipProps = {
  contentStyle: chartTooltipContentStyle,
  labelStyle: chartTooltipLabelStyle,
  itemStyle: { color: "var(--color-text-primary)" },
  cursor: { fill: "var(--color-surface-raised)" },
} as const;

/**
 * Series colors reuse the product's status meanings: neutral for a plain
 * success, amber for a step-up, red for a failure. A legend and tooltip
 * name every series, so identity never rests on color alone.
 */
export const ACTIVITY_SERIES = [
  { key: "success", label: "Signed in", color: CHART_NEUTRAL.bar },
  { key: "mfa", label: "MFA challenged", color: RISK_GRADIENT.mid },
  { key: "failed", label: "Failed", color: RISK_GRADIENT.high },
] as const;

function shortDate(iso: string) {
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}

export function ActivityChart({
  data,
  height = 220,
}: {
  data: AnalyticsOverview["daily"];
  height?: number;
}) {
  const rows = data.map((d) => ({ ...d, label: shortDate(d.date) }));
  return (
    <div>
      <div className="mb-3 flex flex-wrap gap-4" aria-hidden="true">
        {ACTIVITY_SERIES.map((s) => (
          <span
            key={s.key}
            className="text-caption inline-flex items-center gap-1.5"
          >
            <span
              className="h-2.5 w-2.5 rounded-sm"
              style={{ background: s.color }}
            />
            {s.label}
          </span>
        ))}
      </div>
      <ResponsiveContainer width="100%" height={height}>
        <BarChart data={rows} margin={{ top: 4, right: 0, left: 0, bottom: 0 }}>
          <CartesianGrid {...chartGridProps} />
          <XAxis dataKey="label" {...chartAxisProps} minTickGap={16} />
          <YAxis {...chartAxisProps} allowDecimals={false} width={32} />
          <Tooltip {...tooltipProps} />
          {ACTIVITY_SERIES.map((s, i) => (
            <Bar
              key={s.key}
              dataKey={s.key}
              name={s.label}
              stackId="a"
              fill={s.color}
              stroke="var(--color-surface)"
              strokeWidth={1}
              radius={
                i === ACTIVITY_SERIES.length - 1 ? [3, 3, 0, 0] : undefined
              }
              maxBarSize={28}
            />
          ))}
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

/**
 * Scores in ten bands. The part that gets a code is shaded and named in the
 * plot, and every bar has its number, so there is nothing to look up.
 */
export function RiskBandsChart({
  data,
  threshold,
}: {
  data: AnalyticsOverview["riskBands"];
  threshold: number;
}) {
  const max = Math.max(...data.map((b) => b.count), 1);
  // Above this the words don't fit in the shaded part any more.
  const labelInside = threshold <= 0.6;
  return (
    <div className="flex flex-1 flex-col">
      <div className="relative flex min-h-48 flex-1 flex-col">
        <div
          aria-hidden="true"
          className="absolute inset-y-0 right-0 border-l border-dashed border-[var(--color-text-secondary)] bg-[var(--color-surface-hover)]"
          style={{ left: `${threshold * 100}%` }}
        />
        <p
          className={cn(
            "text-caption relative px-2 pt-1.5",
            !labelInside && "text-right"
          )}
          style={
            labelInside
              ? { marginLeft: `${threshold * 100}%` }
              : { marginRight: `${(1 - threshold) * 100}%` }
          }
        >
          Asks for a code from {threshold.toFixed(2)}
        </p>
        <ol className="relative grid flex-1 grid-cols-10 gap-1 pt-2 sm:gap-1.5">
          {data.map((b) => (
            <li
              key={b.min}
              className="flex min-w-0 flex-col justify-end text-center text-xs tabular-nums text-[var(--color-text-secondary)]"
            >
              <span className="sr-only">
                Risk {b.min.toFixed(1)} to {b.max.toFixed(1)}:{" "}
              </span>
              {b.count}
              {/* A box of its own, so 100% leaves room for the number. */}
              <span
                aria-hidden="true"
                className="mt-1 flex min-h-0 items-end"
                style={{ flexBasis: `${(b.count / max) * 100}%` }}
              >
                <span
                  className="block h-full min-h-[3px] w-full rounded-t-[3px]"
                  style={{ background: riskColor(b.min + 0.05) }}
                />
              </span>
            </li>
          ))}
        </ol>
      </div>
      <div
        aria-hidden="true"
        className="flex justify-between border-t border-[var(--color-border-strong)] pt-1.5 text-xs tabular-nums text-[var(--color-text-secondary)]"
      >
        {[0, 0.2, 0.4, 0.6, 0.8, 1].map((v) => (
          <span key={v}>{v.toFixed(1)}</span>
        ))}
      </div>
    </div>
  );
}

/** As tall as the panel beside it. */
export function HourlyChart({ data }: { data: AnalyticsOverview["hourly"] }) {
  const rows = data.map((h) => ({
    ...h,
    label: String(h.hour).padStart(2, "0"),
  }));
  return (
    <div className="relative min-h-44 flex-1">
      <div className="absolute inset-0">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart
            data={rows}
            margin={{ top: 4, right: 0, left: 0, bottom: 0 }}
          >
            <CartesianGrid {...chartGridProps} />
            <XAxis dataKey="label" {...chartAxisProps} interval={2} />
            <YAxis {...chartAxisProps} allowDecimals={false} width={32} />
            <Tooltip
              {...tooltipProps}
              labelFormatter={(l) => `${l}:00\u2013${l}:59 UTC`}
            />
            <Bar
              dataKey="count"
              name="Sign-ins"
              fill={CHART_NEUTRAL.bar}
              radius={[3, 3, 0, 0]}
            />
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}

/** A ranked list: the bar behind each row is its share of the longest one. */
export function RankedBars({
  items,
  total,
  empty,
}: {
  items: { label: string; count: number; href?: string }[];
  /** Denominator for the share shown; without it there is none. */
  total?: number;
  empty: string;
}) {
  const visible = items.filter((i) => i.count > 0);
  if (visible.length === 0) {
    return <p className="text-caption py-4">{empty}</p>;
  }
  const max = Math.max(...visible.map((i) => i.count));
  return (
    <ul className="space-y-1">
      {visible.map((item) => (
        <li
          key={item.label}
          className="relative flex justify-between gap-4 overflow-hidden rounded-[var(--radius-sm)] px-2 py-1.5 text-sm"
        >
          <span
            aria-hidden="true"
            className="absolute inset-y-0 left-0 rounded-[var(--radius-sm)] bg-[var(--color-surface-raised)]"
            style={{ width: `${(item.count / max) * 100}%` }}
          />
          <span className="relative min-w-0 text-[var(--color-text-primary)] [overflow-wrap:anywhere]">
            {item.href ? (
              <Link
                href={item.href}
                className="underline-offset-4 hover:underline"
              >
                {item.label}
              </Link>
            ) : (
              item.label
            )}
          </span>
          <span className="relative shrink-0 tabular-nums text-[var(--color-text-secondary)]">
            {item.count.toLocaleString("en-US")}
            {total ? ` (${Math.round((item.count / total) * 100)}%)` : ""}
          </span>
        </li>
      ))}
    </ul>
  );
}
