"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { AlertTriangle, Eye, ShieldAlert, Store, Users } from "lucide-react";
import { AccountsTable } from "@/components/app/AccountsTable";
import { MetricCard } from "@/components/app/MetricCard";
import { VisitsChart } from "@/components/charts/VisitsChart";
import { Button, buttonVariants } from "@/components/ui/Button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { Skeleton } from "@/components/ui/Skeleton";
import {
  ApiError,
  errorText,
  fetchOwnerOverview,
  type OwnerOverview,
} from "@/lib/api";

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
      <h1 className="text-display-xl">Owner</h1>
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
                  href="/app/settings"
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
          {data ? (
            <Figures data={data} />
          ) : (
            <Skeleton className="h-96 w-full" />
          )}
          <section className="space-y-4">
            <h2 className="text-display-md">Customers</h2>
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
    <>
      <div className="grid gap-4 sm:grid-cols-3">
        <MetricCard
          icon={<Store />}
          label="Customers"
          value={data.customers}
          hint={`${data.newCustomers} new in the last 7 days`}
        />
        <MetricCard
          icon={<Users />}
          label="Users in all apps"
          value={data.users}
        />
        <MetricCard
          icon={<Eye />}
          label="Website visitors today"
          value={today.visitors}
          hint={`${today.views} page${today.views === 1 ? "" : "s"} opened`}
        />
      </div>
      <Card>
        <CardHeader>
          <CardTitle>Website visitors, last 30 days</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-6 lg:grid-cols-[2fr_1fr]">
          <VisitsChart days={days} />
          <div>
            <h4 className="text-caption mb-2">Pages opened</h4>
            {pages.length === 0 ? (
              <p className="text-body text-[var(--color-text-secondary)]">
                No visits yet.
              </p>
            ) : (
              <ul className="space-y-2 text-sm">
                {pages.map(({ page, views }) => (
                  <li key={page} className="flex justify-between gap-4">
                    <span>{page === "/" ? "Home" : page}</span>
                    <span className="text-data">{views}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <p className="text-caption lg:col-span-2">
            Days start at midnight UTC. Your own visits count too, most bots
            don&apos;t.
          </p>
        </CardContent>
      </Card>
    </>
  );
}
