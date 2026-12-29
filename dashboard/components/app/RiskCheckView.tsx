"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { AlertTriangle, Check } from "lucide-react";
import { Snippet } from "@/components/marketing/Snippet";
import { Button, buttonVariants } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { Skeleton } from "@/components/ui/Skeleton";
import { RiskBadge } from "@/components/ui/Badge";
import {
  errorText,
  fetchRiskCheckReport,
  type RiskCheckReport,
  type RiskCheckWarning,
} from "@/lib/api";
import { RISK_CURL } from "@/lib/risk-check-files";
import { Meter } from "./UsageAndPlan";
import { RiskCheckTable } from "./RiskCheckTable";

const n = (value: number) => value.toLocaleString("en-US");
const people = (count: number, one: string, many: string) =>
  `${n(count)} ${count === 1 ? one : many}`;

const WARNINGS: Record<RiskCheckWarning, { title: string; text: string }> = {
  no_outcomes: {
    title: "Most checks have no outcome",
    text: "We only learn a user's habits from sign-ins that you say went through. Send completed: true with the check, or report the outcome after it.",
  },
  devices_not_kept: {
    title: "Nearly every sign-in comes from a new device",
    text: "The device ID probably isn't kept. Store it in a cookie that lasts, and don't delete it when someone signs out.",
  },
  shared_device: {
    title: "Many users share one device ID",
    text: "Make a random ID for each browser or phone. A fixed text, or an ID made from the browser's name, is the same for many people.",
  },
  no_location: {
    title: "Most addresses have no location",
    text: "Without one we can't notice impossible travel. You may be sending your proxy's private address instead of the visitor's.",
  },
  same_address: {
    title: "Most sign-ins come from one IP address",
    text: "That is probably your own proxy or CDN. Send the visitor's address, from the header that your proxy sets.",
  },
  no_failures: {
    title: "No wrong passwords reported in 30 days",
    text: "Wrong passwords just before a sign-in are one of the strongest signs of guessing. Report each one, so the next check can count them.",
  },
};

const guide = (
  <Link href="/risk-check" className={buttonVariants({ variant: "secondary" })}>
    Read the guide
  </Link>
);

function Start() {
  return (
    <Card className="p-6">
      <h2 className="text-body font-medium text-[var(--color-text-primary)]">
        Send your first check
      </h2>
      <p className="text-caption mt-1 max-w-xl">
        Call it from your server after the password was right, with your secret
        key from the{" "}
        <Link
          href="/app/api-keys"
          className="text-[var(--color-text-primary)] underline underline-offset-2"
        >
          API keys
        </Link>{" "}
        page. A user&apos;s first sign-in has no score yet: there is nothing to
        compare it with.
      </p>
      <Snippet file="Terminal" code={RISK_CURL} />
      {guide}
    </Card>
  );
}

function Setup({ report }: { report: RiskCheckReport }) {
  const { totals, warnings } = report;
  const facts = [
    [people(totals.scored, "check", "checks"), "with a score"],
    [
      people(totals.noHistory, "check", "checks"),
      "without: the user had no history yet",
    ],
    ...(totals.engineUnavailable > 0
      ? [
          [
            people(totals.engineUnavailable, "check", "checks"),
            "without: our risk engine didn't answer in time",
          ],
        ]
      : []),
    [
      `${n(totals.usersWithEnoughHistory)} of ${people(totals.users, "user", "users")}`,
      "with ten sign-ins or more, enough to know their usual hours",
    ],
  ];
  return (
    <Card className="space-y-5 p-6">
      <div>
        <h2 className="text-body font-medium text-[var(--color-text-primary)]">
          Is it set up right?
        </h2>
        <p className="text-caption mt-1">The last {report.days} days.</p>
      </div>
      <ul className="space-y-1.5">
        {facts.map(([count, what]) => (
          <li key={what} className="text-body">
            <span className="text-[var(--color-text-primary)]">{count}</span>{" "}
            <span className="text-[var(--color-text-secondary)]">{what}</span>
          </li>
        ))}
      </ul>
      {warnings.length === 0 ? (
        <p className="text-caption flex items-center gap-2">
          <Check className="h-4 w-4 shrink-0" aria-hidden="true" />
          {totals.checks < 20
            ? "Nothing looks wrong so far. We can tell more after 20 checks."
            : "Nothing looks wrong."}
        </p>
      ) : (
        <ul className="space-y-4">
          {warnings.map((name) => (
            <li key={name} className="flex gap-3">
              <AlertTriangle
                className="mt-0.5 h-4 w-4 shrink-0 text-[var(--color-warning)]"
                aria-hidden="true"
              />
              <div>
                <p className="text-body font-medium text-[var(--color-text-primary)]">
                  {WARNINGS[name].title}
                </p>
                <p className="text-caption mt-0.5 max-w-xl">
                  {WARNINGS[name].text}
                </p>
              </div>
            </li>
          ))}
        </ul>
      )}
      <Meter
        label="Checks this month"
        used={report.usedThisMonth}
        limit={report.limit}
      />
    </Card>
  );
}

function WhatIf({ report }: { report: RiskCheckReport }) {
  const [percent, setPercent] = useState(70);
  const add = (
    key: "total" | "confirmed" | "failed" | "takeovers",
    above: boolean
  ) =>
    report.scores
      .filter((s) => s.percent >= percent === above)
      .reduce((sum, s) => sum + s[key], 0);

  const asked = add("total", true);
  const confirmed = add("confirmed", true);
  const failed = add("failed", true);
  const caught = add("takeovers", true);
  const missed = add("takeovers", false);
  const unscored = report.totals.takeoversWithoutScore;
  const unknown = asked - confirmed - failed - caught;
  const rows: [string, number][] = [
    ["were the real user: they passed your own check", confirmed],
    ["failed your own check", failed],
    ["were takeovers that you reported", caught],
    ["we can't tell: you didn't ask, or didn't tell us", unknown],
  ];

  return (
    <Card className="space-y-5 p-6" signal>
      <div>
        <h2 className="text-body font-medium text-[var(--color-text-primary)]">
          What would a limit have done?
        </h2>
        <p className="text-caption mt-1 max-w-xl">
          Try one on the sign-ins of the last {report.days} days before your app
          acts on the score. Four weeks of sign-ins make a fair test.
        </p>
      </div>
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <label htmlFor="what-if" className="text-body">
            Ask for a code from this score on
          </label>
          <RiskBadge score={percent / 100} />
        </div>
        <input
          id="what-if"
          type="range"
          min={1}
          max={100}
          value={percent}
          onChange={(e) => setPercent(Number(e.target.value))}
          aria-valuetext={(percent / 100).toFixed(2)}
          className="risk-slider"
        />
      </div>
      <div aria-live="polite" className="space-y-3">
        <p className="text-body text-[var(--color-text-primary)]">
          You would have asked at {n(asked)} of{" "}
          {people(report.totals.scored, "scored sign-in", "scored sign-ins")}.
        </p>
        {asked > 0 && (
          <ul className="space-y-1.5">
            {rows.map(([what, count]) => (
              <li key={what} className="text-body flex gap-3">
                <span className="text-data w-14 shrink-0 text-right text-[var(--color-text-primary)]">
                  {n(count)}
                </span>
                <span className="min-w-0 text-[var(--color-text-secondary)]">
                  {what}
                </span>
              </li>
            ))}
          </ul>
        )}
        {missed + unscored > 0 && (
          <p className="text-body flex gap-2">
            <AlertTriangle
              className="mt-0.5 h-4 w-4 shrink-0 text-[var(--color-warning)]"
              aria-hidden="true"
            />
            <span>
              {people(
                missed + unscored,
                "takeover would have got through",
                "takeovers would have got through"
              )}
              {unscored > 0 && `, ${n(unscored)} of them without any score`}.
            </span>
          </p>
        )}
      </div>
    </Card>
  );
}

export function RiskCheckView() {
  const [report, setReport] = useState<RiskCheckReport | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setReport(await fetchRiskCheckReport());
      setError(null);
    } catch (err) {
      setError(errorText(err));
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  if (error) {
    return (
      <Card>
        <EmptyState
          icon={<AlertTriangle />}
          title="Couldn't load your risk checks"
          description={error}
          action={
            <Button variant="secondary" size="sm" onClick={() => void load()}>
              Try again
            </Button>
          }
        />
      </Card>
    );
  }
  if (!report) {
    return (
      <Card className="space-y-3 p-6">
        <Skeleton className="h-5 w-48" />
        <Skeleton className="h-4 w-full max-w-80" />
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      {report.totals.checks === 0 ? (
        <Start />
      ) : (
        <>
          <div className="grid items-start gap-4 xl:grid-cols-2">
            <Setup report={report} />
            <WhatIf report={report} />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
            <h2 className="text-display-md">Checks</h2>
            {guide}
          </div>
        </>
      )}
      <RiskCheckTable
        hideWhenEmpty={report.totals.checks === 0}
        onChange={load}
      />
    </div>
  );
}
