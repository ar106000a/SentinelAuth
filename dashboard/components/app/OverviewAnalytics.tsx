"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { PageHeader } from "@/components/ui/PageHeader";
import { Panel } from "@/components/ui/Panel";
import { Segmented } from "@/components/ui/Segmented";
import { Skeleton } from "@/components/ui/Skeleton";
import { MetricCard, MetricRow } from "@/components/app/MetricCard";
import { CardSkeleton, ListError } from "@/components/app/ListStates";
import { SetupCommand } from "@/components/app/SetupCommand";
import {
  ChartSkeleton,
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

const RANGES = [7, 30, 90].map((value) => ({ value, label: `${value} days` }));

const n = (value: number) => value.toLocaleString("en-US");

type LoadState =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; data: AnalyticsOverview };

const pct = (part: number, whole: number) =>
  whole === 0
    ? "—"
    : `${((part / whole) * 100).toFixed(part === whole ? 0 : 1)}%`;

/** Everything on the overview, from one /dashboard/analytics/overview call. */
export function OverviewAnalytics({ failOpen }: { failOpen: boolean }) {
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
    <div className="space-y-5">
      <PageHeader
        title="Overview"
        actions={
          <Segmented
            label="Time range"
            options={RANGES}
            value={days}
            onChange={setDays}
          />
        }
      />

      {state.status === "error" && (
        <ListError
          title="Couldn't load the overview"
          description={state.message}
          onRetry={() => load(days)}
        />
      )}
      {state.status === "loading" && <OverviewSkeleton />}
      {state.status === "ready" && (
        <div
          aria-busy={refreshing}
          className={cn(
            "space-y-4 transition-opacity",
            refreshing && "opacity-50"
          )}
        >
          <OverviewBody data={state.data} failOpen={failOpen} />
        </div>
      )}
    </div>
  );
}

function OverviewSkeleton() {
  return (
    <div className="space-y-4">
      <Card>
        <MetricRow>
          {Array.from({ length: 5 }).map((_, i) => (
            <div
              key={i}
              className="space-y-2.5 bg-[var(--color-surface)] px-5 py-4"
            >
              <Skeleton className="h-3.5 w-24" />
              <Skeleton className="h-7 w-20" />
              <Skeleton className="h-3.5 w-28 max-w-full" />
            </div>
          ))}
        </MetricRow>
        <div className="p-5">
          <ChartSkeleton height={250} />
        </div>
      </Card>
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1.9fr)_minmax(0,1fr)]">
        <CardSkeleton className="h-72" />
        <CardSkeleton className="h-72" />
      </div>
    </div>
  );
}

/** A line under "Worth a look". Without an `href` there is nothing to open. */
function Look({
  count,
  title,
  text,
  href,
}: {
  count?: number;
  title: string;
  text: string;
  href?: string;
}) {
  const body: ReactNode = (
    <>
      {count !== undefined && (
        <span className="min-w-8 font-display text-lg font-semibold tabular-nums">
          {n(count)}
        </span>
      )}
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium">{title}</span>
        <span className="text-caption block">{text}</span>
      </span>
      {href && (
        <ChevronRight
          className="h-4 w-4 shrink-0 text-[var(--color-text-secondary)]"
          aria-hidden="true"
        />
      )}
    </>
  );
  const row = "flex items-center gap-3 py-2.5";
  return (
    <li className="border-t border-[var(--color-border)] first:border-t-0">
      {href ? (
        <Link
          href={href}
          className={cn(
            row,
            "-mx-2 rounded-[var(--radius-sm)] px-2 transition-colors hover:bg-[var(--color-surface-hover)]"
          )}
        >
          {body}
        </Link>
      ) : (
        <div className={row}>{body}</div>
      )}
    </li>
  );
}

function OverviewBody({
  data,
  failOpen,
}: {
  data: AnalyticsOverview;
  failOpen: boolean;
}) {
  const t = data.totals;
  const scored = data.riskBands.reduce((sum, b) => sum + b.count, 0);
  const signedIn = t.successfulLogins;
  const passwordChecks = signedIn + t.failedLogins;
  const threshold = data.riskThreshold;
  // The lists these open cover the same days as the figures.
  const logs = (filter: Record<string, string>) =>
    `/app/audit-logs?${new URLSearchParams({ ...filter, days: String(data.range.days) })}`;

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
      <Card>
        <MetricRow>
          <MetricCard
            label="Sign-in attempts"
            value={n(t.attempts)}
            hint={`${n(signedIn)} succeeded, ${n(t.failedLogins)} failed`}
          />
          <MetricCard
            label="Success rate"
            value={pct(signedIn, passwordChecks)}
            hint="Of completed password checks"
          />
          <MetricCard
            label="MFA challenge rate"
            value={pct(t.mfaChallenges, t.attempts)}
            hint={`${n(t.mfaPassed)} passed, ${n(t.mfaFailed)} wrong ${t.mfaFailed === 1 ? "code" : "codes"}`}
          />
          <MetricCard
            label="Active users"
            value={n(t.activeUsers)}
            hint="Signed in at least once"
          />
          <MetricCard
            label="New users"
            value={n(t.newUsers)}
            hint="Registered"
          />
        </MetricRow>
        <div className="px-5 py-4">
          <h2 className="sr-only">Daily activity</h2>
          <ActivityChart data={data.daily} />
        </div>
      </Card>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1.9fr)_minmax(0,1fr)]">
        <Panel
          signal
          title="Risk scores"
          hint={
            t.averageRisk === null
              ? undefined
              : `${n(scored)} scored sign-in${scored === 1 ? "" : "s"}, ${t.averageRisk.toFixed(2)} on average. ${n(t.highRiskAttempts)} reached your threshold.`
          }
        >
          {scored === 0 ? (
            <ChartEmptyState
              height={200}
              title="No scored sign-ins yet"
              description="A sign-in gets its score once the password is right."
            />
          ) : (
            <RiskBandsChart data={data.riskBands} threshold={threshold} />
          )}
        </Panel>

        <Panel title="Worth a look">
          <ul className="-mt-1">
            <Look
              count={t.securityAlerts}
              title="Security alerts"
              text="Token reuse, impossible travel, velocity"
              href={logs({ event: "group:Threats" })}
            />
            <Look
              count={t.highRiskAttempts}
              title="High-risk sign-ins"
              text={`At or above the ${threshold.toFixed(2)} threshold`}
              href={logs({ event: "scored", minRisk: String(threshold) })}
            />
            <Look
              count={t.fallbackScores}
              title="Fallback scores"
              text={
                t.fallbackScores > 0
                  ? "The risk engine was unreachable for these"
                  : "Every sign-in was scored by the model"
              }
            />
            <Look
              title="If the risk engine is down"
              text={
                failOpen
                  ? "Fail open: sign-ins are allowed through"
                  : "Fail closed: sign-ins are blocked"
              }
              href="/app/settings#risk"
            />
          </ul>
        </Panel>

        <Panel
          title="Sign-ins by hour"
          hint="Successful sign-ins by hour of day, UTC."
        >
          <HourlyChart data={data.hourly} />
        </Panel>

        <Panel
          title="What raised risk"
          hint="How often each signal was present in a scored sign-in."
        >
          <RankedBars
            items={data.signals}
            total={scored || undefined}
            empty="No risk signals recorded in this range."
          />
        </Panel>
      </div>

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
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
          className="md:max-xl:col-span-2"
        >
          <RankedBars
            items={data.targetedAccounts.map((a) => ({
              label: a.email,
              count: a.failed,
              href: logs({ event: "login_failed", user: a.email }),
            }))}
            empty="No failed sign-ins against existing accounts."
          />
        </Panel>
      </div>
    </>
  );
}
