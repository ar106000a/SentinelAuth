"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import Link from "next/link";
import {
  Activity,
  AlertTriangle,
  Gauge,
  KeyRound,
  LogIn,
  ShieldAlert,
  UserPlus,
  Users,
} from "lucide-react";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/Card";
import { Skeleton } from "@/components/ui/Skeleton";
import { RiskBadge } from "@/components/ui/Badge";
import { MetricCard } from "@/components/app/MetricCard";
import { SetupCommand } from "@/components/app/SetupCommand";
import {
  ChartSkeleton,
  ChartErrorState,
  ChartEmptyState,
} from "@/components/charts/ChartStates";
import {
  ActivityChart,
  HourlyChart,
  RankedBars,
  RiskBandsChart,
} from "@/components/charts/OverviewCharts";
import {
  fetchAnalyticsOverview,
  ApiError,
  type AnalyticsOverview,
} from "@/lib/api";
import { formatReason } from "@/lib/audit-log-format";
import { cn } from "@/lib/cn";

const RANGES = [7, 30, 90] as const;

type LoadState =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; data: AnalyticsOverview };

const pct = (part: number, whole: number) =>
  whole === 0
    ? "—"
    : `${((part / whole) * 100).toFixed(part === whole ? 0 : 1)}%`;

/** Everything on the overview, from one /dashboard/analytics/overview call. */
export function OverviewAnalytics() {
  const [days, setDays] = useState<number>(30);
  const [state, setState] = useState<LoadState>({ status: "loading" });
  const [refreshing, setRefreshing] = useState(false);

  // Changing the range keeps the old figures on screen until the new ones
  // arrive. An answer for a range that is no longer selected is dropped.
  const latest = useRef(0);
  const load = useCallback((range: number) => {
    const request = ++latest.current;
    setRefreshing(true);
    fetchAnalyticsOverview(range)
      .then((data) => {
        if (request !== latest.current) return;
        setRefreshing(false);
        setState({ status: "ready", data });
      })
      .catch((err) => {
        if (request !== latest.current) return;
        setRefreshing(false);
        setState({
          status: "error",
          message:
            err instanceof ApiError ? err.message : "Couldn't load analytics.",
        });
      });
  }, []);

  useEffect(() => load(days), [days, load]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-display-md">Activity</h2>
        <div
          role="radiogroup"
          aria-label="Time range"
          className="inline-flex rounded-[var(--radius-sm)] border border-[var(--color-border-strong)] p-0.5"
        >
          {RANGES.map((r) => (
            <button
              key={r}
              role="radio"
              aria-checked={days === r}
              onClick={() => setDays(r)}
              className={cn(
                "rounded-[calc(var(--radius-sm)-2px)] px-3 py-1.5 text-sm transition-colors",
                days === r
                  ? "bg-[var(--color-surface-raised)] text-[var(--color-text-primary)]"
                  : "text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]"
              )}
            >
              {r} days
            </button>
          ))}
        </div>
      </div>

      {state.status === "error" && (
        <Card>
          <ChartErrorState onRetry={() => load(days)} />
        </Card>
      )}
      {state.status === "loading" && <OverviewSkeleton />}
      {state.status === "ready" && (
        <div
          aria-busy={refreshing}
          className={cn(
            "space-y-6 transition-opacity",
            refreshing && "opacity-50"
          )}
        >
          <OverviewBody data={state.data} />
        </div>
      )}
    </div>
  );
}

function OverviewSkeleton() {
  return (
    <>
      <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
        {Array.from({ length: 8 }).map((_, i) => (
          <Skeleton key={i} className="h-28 w-full" />
        ))}
      </div>
      <div className="grid gap-4 sm:gap-6 xl:grid-cols-2">
        <Card className="p-6">
          <ChartSkeleton />
        </Card>
        <Card className="p-6">
          <ChartSkeleton />
        </Card>
      </div>
    </>
  );
}

function Panel({
  title,
  hint,
  className,
  children,
}: {
  title: string;
  hint?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <Card signal className={cn("min-w-0", className)}>
      <CardHeader className="flex-col items-start gap-1">
        <CardTitle>{title}</CardTitle>
        {hint && <p className="text-caption">{hint}</p>}
      </CardHeader>
      <CardContent className="pt-4">{children}</CardContent>
    </Card>
  );
}

function OverviewBody({ data }: { data: AnalyticsOverview }) {
  const t = data.totals;
  const scored = data.riskBands.reduce((n, b) => n + b.count, 0);
  const signedIn = t.successfulLogins;
  const passwordChecks = signedIn + t.failedLogins;

  if (t.attempts === 0 && t.logouts === 0 && t.newUsers === 0) {
    return (
      <>
        <SetupCommand />
        <Card>
          <ChartEmptyState
            title={`No activity in the last ${data.range.days} days`}
            description="Sign-ins, MFA challenges and failures will show up here once your app sends traffic."
          />
        </Card>
      </>
    );
  }

  return (
    <>
      <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
        <MetricCard
          icon={<LogIn />}
          label="Sign-in attempts"
          value={t.attempts}
          hint={`${signedIn} succeeded · ${t.failedLogins} failed`}
        />
        <MetricCard
          icon={<Activity />}
          label="Success rate"
          value={pct(signedIn, passwordChecks)}
          hint="Of attempts that reached a password check"
        />
        <MetricCard
          icon={<KeyRound />}
          label="MFA challenge rate"
          value={pct(t.mfaChallenges, t.attempts)}
          hint={`${t.mfaPassed} passed · ${t.mfaFailed} wrong codes`}
        />
        <MetricCard
          icon={<Gauge />}
          label="Average risk"
          value={
            t.averageRisk === null ? (
              "—"
            ) : (
              <RiskBadge score={t.averageRisk} size="lg" />
            )
          }
          hint={`${t.highRiskAttempts} at or above the ${data.riskThreshold.toFixed(2)} threshold`}
        />
        <MetricCard
          icon={<Users />}
          label="Active users"
          value={t.activeUsers}
          hint="Signed in at least once"
        />
        <MetricCard
          icon={<UserPlus />}
          label="New users"
          value={t.newUsers}
          hint="Registered"
        />
        <MetricCard
          icon={<ShieldAlert />}
          label="Security alerts"
          value={t.securityAlerts}
          hint="Token reuse, impossible travel, velocity"
        />
        <MetricCard
          icon={<AlertTriangle />}
          label="Fallback scores"
          value={t.fallbackScores}
          hint={
            t.fallbackScores > 0
              ? "AI engine was unreachable for these"
              : "Every sign-in was scored by the model"
          }
        />
      </div>

      <div className="grid gap-4 sm:gap-6 xl:grid-cols-2">
        <Panel
          title="Daily activity"
          hint="Successful sign-ins, step-ups to MFA and failures per day."
        >
          <ActivityChart data={data.daily} />
        </Panel>

        <Panel
          title="Risk score distribution"
          hint={`${scored} scored sign-in${scored === 1 ? "" : "s"}. Scores at or above the line are challenged with MFA.`}
        >
          {scored === 0 ? (
            <ChartEmptyState title="No scored sign-ins yet" />
          ) : (
            <RiskBandsChart
              data={data.riskBands}
              threshold={data.riskThreshold}
            />
          )}
        </Panel>

        <Panel
          title="What raised risk"
          hint="How often each signal the model uses was present in a scored sign-in."
        >
          <RankedBars
            items={data.signals.map((s) => ({
              label: s.label,
              count: s.count,
            }))}
            total={scored || undefined}
            empty="No risk signals recorded in this range."
          />
        </Panel>

        <Panel
          title="Sign-ins by hour"
          hint="Successful sign-ins by hour of day, UTC."
        >
          <HourlyChart data={data.hourly} />
        </Panel>

        <Panel title="Why MFA was required">
          <RankedBars
            items={data.mfaReasons.map((r) => ({
              label: formatReason(r.reason),
              count: r.count,
            }))}
            total={t.mfaChallenges || undefined}
            empty="No MFA challenges in this range."
          />
        </Panel>

        <Panel title="Why sign-ins failed">
          <RankedBars
            items={data.failureReasons.map((r) => ({
              label: formatReason(r.reason),
              count: r.count,
            }))}
            total={t.failedLogins || undefined}
            empty="No failed sign-ins in this range."
          />
        </Panel>

        <Panel
          title="Most targeted accounts"
          hint="Accounts with the most failed sign-ins."
          className="xl:col-span-2"
        >
          <RankedBars
            items={data.targetedAccounts.map((a) => ({
              label: a.email,
              count: a.failed,
            }))}
            empty="No failed sign-ins against existing accounts."
          />
          {data.targetedAccounts.length > 0 && (
            <Link
              href="/app/audit-logs"
              className="text-caption mt-4 inline-block underline underline-offset-4 hover:text-[var(--color-text-primary)]"
            >
              Open the audit log
            </Link>
          )}
        </Panel>
      </div>
    </>
  );
}
