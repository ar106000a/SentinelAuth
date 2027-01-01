"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { AlertTriangle, ShieldAlert } from "lucide-react";
import { CardSkeleton } from "@/components/app/ListStates";
import { AccountsTable } from "@/components/app/AccountsTable";
import { MetricCard, MetricRow } from "@/components/app/MetricCard";
import { VisitsChart } from "@/components/charts/VisitsChart";
import { Button, buttonVariants } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { PageHeader } from "@/components/ui/PageHeader";
import {
  ApiError,
  errorText,
  fetchOwnerOverview,
  type OwnerOverview,
} from "@/lib/api";

const n = (value: number) => value.toLocaleString("en-US");

export function OwnerPage() {
  const [data, setData] = useState<OwnerOverview | null>(null);
  const [error, setError] = useState<unknown>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      setData(await fetchOwnerOverview());
    } catch (err) {
      setError(err);
    }
  }, []);
  useEffect(() => void load(), [load]);

  const needsTwoFactor =
    error instanceof ApiError && error.code === "OWNER_NEEDS_TWO_FACTOR";

  return (
    <div className="space-y-6">
      <PageHeader
        title="Owner"
        description="Every customer of this server, and who visits the website."
      />
      {error !== null ? (
        <Card>
          <EmptyState
            icon={needsTwoFactor ? <ShieldAlert /> : <AlertTriangle />}
            title={
              needsTwoFactor
                ? "Turn on two-factor first"
                : "Couldn't load this page"
            }
            description={
              needsTwoFactor
                ? "This page can close every customer's account, so a password alone isn't enough to open it."
                : errorText(error)
            }
            action={
              needsTwoFactor ? (
                <Link
                  href="/app/settings#your-login"
                  className={buttonVariants({ size: "sm" })}
                >
                  Open Settings
                </Link>
              ) : (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => void load()}
                >
                  Try again
                </Button>
              )
            }
          />
        </Card>
      ) : (
        <>
          {data ? <Figures data={data} /> : <CardSkeleton className="h-96" />}
          <section className="space-y-3">
            <h2 className="text-heading">Customers</h2>
            <AccountsTable />
          </section>
        </>
      )}
    </div>
  );
}

function Figures({ data }: { data: OwnerOverview }) {
  const { days, pages } = data.visits;
  const today = days[days.length - 1];
  return (
    <Card>
      <MetricRow>
        <MetricCard
          label="Customers"
          value={n(data.customers)}
          hint={`${n(data.newCustomers)} new in the last 7 days`}
        />
        <MetricCard label="Users in all apps" value={n(data.users)} />
        <MetricCard
          label="Website visitors today"
          value={n(today.visitors)}
          hint={`${n(today.views)} page${today.views === 1 ? "" : "s"} opened`}
        />
      </MetricRow>
      <div className="grid gap-x-10 gap-y-5 p-5 lg:grid-cols-[2fr_1fr]">
        <section>
          <h2 className="text-heading">Website visitors, last 30 days</h2>
          <p className="text-caption mb-3 mt-0.5">
            Days start at midnight UTC. Your own visits count too, most bots
            don&apos;t.
          </p>
          <VisitsChart days={days} />
        </section>
        <section>
          <h2 className="text-heading mb-1">Pages opened</h2>
          {pages.length === 0 ? (
            <p className="text-body text-[var(--color-text-secondary)]">
              No visits yet.
            </p>
          ) : (
            <ul>
              {pages.map(({ page, views }) => (
                <li
                  key={page}
                  className="text-body flex justify-between gap-4 border-t border-[var(--color-border)] py-1.5 first:border-t-0"
                >
                  <span className="min-w-0 truncate">
                    {page === "/" ? "Home" : page}
                  </span>
                  <span className="tabular-nums text-[var(--color-text-secondary)]">
                    {n(views)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </Card>
  );
}
