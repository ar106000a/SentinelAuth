"use client";

import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  chartAxisProps,
  chartGridProps,
  chartTooltipContentStyle,
  chartTooltipLabelStyle,
} from "@/lib/chart-theme";
import { CHART_NEUTRAL } from "@/lib/tokens";
import type { OwnerOverview } from "@/lib/api";

const shortDay = (day: string) =>
  new Date(day).toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });

/** Visitors per day. Plain bars: the gradient is for risk only. */
export function VisitsChart({
  days,
}: {
  days: OwnerOverview["visits"]["days"];
}) {
  return (
    <ResponsiveContainer width="100%" height={220}>
      <BarChart data={days} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
        <CartesianGrid {...chartGridProps} />
        <XAxis dataKey="day" tickFormatter={shortDay} {...chartAxisProps} />
        <YAxis {...chartAxisProps} allowDecimals={false} width={32} />
        <Tooltip
          contentStyle={chartTooltipContentStyle}
          labelStyle={chartTooltipLabelStyle}
          labelFormatter={(day) => shortDay(String(day))}
          cursor={{ fill: "var(--color-surface-raised)" }}
        />
        <Bar
          dataKey="visitors"
          name="Visitors"
          fill={CHART_NEUTRAL.bar}
          radius={[4, 4, 0, 0]}
        />
      </BarChart>
    </ResponsiveContainer>
  );
}
