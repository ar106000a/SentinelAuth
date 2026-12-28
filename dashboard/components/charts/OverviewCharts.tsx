"use client";

import {
  BarChart,
  Bar,
  Cell,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ReferenceLine,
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
  height = 240,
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
        <BarChart data={rows} margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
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
                i === ACTIVITY_SERIES.length - 1 ? [4, 4, 0, 0] : undefined
              }
              maxBarSize={28}
            />
          ))}
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

export function RiskBandsChart({
  data,
  threshold,
  height = 240,
}: {
  data: AnalyticsOverview["riskBands"];
  threshold: number;
  height?: number;
}) {
  const rows = data.map((b) => ({ ...b, label: b.min.toFixed(1) }));
  // Bands are categorical on the axis; mark the band the threshold falls in.
  const thresholdLabel = Math.min(Math.floor(threshold * 10), 9) / 10;
  return (
    <ResponsiveContainer width="100%" height={height}>
      <BarChart data={rows} margin={{ top: 20, right: 8, left: 0, bottom: 0 }}>
        <CartesianGrid {...chartGridProps} />
        <XAxis dataKey="label" {...chartAxisProps} />
        <YAxis {...chartAxisProps} allowDecimals={false} width={32} />
        <Tooltip
          {...tooltipProps}
          labelFormatter={(_, p) => {
            const b = p?.[0]?.payload as
              | { min: number; max: number }
              | undefined;
            return b ? `Risk ${b.min.toFixed(1)}–${b.max.toFixed(1)}` : "";
          }}
        />
        <ReferenceLine
          x={thresholdLabel.toFixed(1)}
          stroke="var(--color-text-secondary)"
          strokeDasharray="4 4"
          label={{
            value: `MFA threshold ${threshold.toFixed(2)}`,
            position: "top",
            fill: "var(--color-text-secondary)",
            fontSize: 11,
          }}
        />
        <Bar
          dataKey="count"
          name="Sign-ins"
          radius={[4, 4, 0, 0]}
          maxBarSize={36}
        >
          {rows.map((b) => (
            <Cell key={b.label} fill={riskColor(b.min + 0.05)} />
          ))}
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  );
}

export function HourlyChart({
  data,
  height = 200,
}: {
  data: AnalyticsOverview["hourly"];
  height?: number;
}) {
  const rows = data.map((h) => ({
    ...h,
    label: String(h.hour).padStart(2, "0"),
  }));
  return (
    <ResponsiveContainer width="100%" height={height}>
      <BarChart data={rows} margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
        <CartesianGrid {...chartGridProps} />
        <XAxis dataKey="label" {...chartAxisProps} interval={2} />
        <YAxis {...chartAxisProps} allowDecimals={false} width={32} />
        <Tooltip
          {...tooltipProps}
          labelFormatter={(l) => `${l}:00–${l}:59 UTC`}
        />
        <Bar
          dataKey="count"
          name="Sign-ins"
          fill={CHART_NEUTRAL.bar}
          radius={[4, 4, 0, 0]}
        />
      </BarChart>
    </ResponsiveContainer>
  );
}

/** A ranked list with proportional bars: easier to read than a chart for a few labelled items. */
export function RankedBars({
  items,
  total,
  empty,
}: {
  items: { label: string; count: number }[];
  /** Denominator for the share shown; defaults to the largest item. */
  total?: number;
  empty: string;
}) {
  const visible = items.filter((i) => i.count > 0);
  if (visible.length === 0) {
    return <p className="text-caption py-6 text-center">{empty}</p>;
  }
  const max = Math.max(...visible.map((i) => i.count));
  return (
    <ul className="space-y-2.5">
      {visible.map((item) => (
        <li key={item.label}>
          <div className="flex justify-between gap-4 text-sm">
            <span className="min-w-0 text-[var(--color-text-primary)] [overflow-wrap:anywhere]">
              {item.label}
            </span>
            <span className="text-data shrink-0 text-xs text-[var(--color-text-secondary)]">
              {item.count}
              {total ? ` · ${Math.round((item.count / total) * 100)}%` : ""}
            </span>
          </div>
          <div className="mt-1 h-1.5 rounded-full bg-[var(--color-surface-raised)]">
            <div
              className="h-1.5 rounded-full"
              style={{
                width: `${(item.count / max) * 100}%`,
                background: CHART_NEUTRAL.bar,
              }}
            />
          </div>
        </li>
      ))}
    </ul>
  );
}
