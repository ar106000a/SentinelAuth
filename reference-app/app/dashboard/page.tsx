"use client";

import Link from "next/link";
import { Card, PageHeader, StatusBadge, buttonPrimary } from "../components/ui";
import { useAuth } from "@sentinelauth/react";
import { byNewest, money, shortDate, useWorkspace } from "../lib/store";

export default function OverviewPage() {
  const { user } = useAuth();
  const { data } = useWorkspace(user?.id);
  if (!data || !user) return null;

  const { invoices, clients } = data;
  const clientName = (id: string) =>
    clients.find((c) => c.id === id)?.name ?? "Unknown client";
  const sum = (s: string[]) =>
    invoices
      .filter((i) => s.includes(i.status))
      .reduce((t, i) => t + i.amount, 0);
  const outstanding = sum(["sent", "overdue"]);
  const overdue = invoices.filter((i) => i.status === "overdue");
  const name = user.email.split("@")[0];

  return (
    <>
      <PageHeader
        title={`Good to see you, ${name}`}
        subtitle="Here's where your money is."
        action={
          <Link href="/dashboard/invoices?new=1" className={buttonPrimary}>
            New invoice
          </Link>
        }
      />

      <div className="grid gap-4 sm:grid-cols-3">
        <Kpi
          label="Outstanding"
          value={money(outstanding)}
          hint={`${invoices.filter((i) => i.status === "sent" || i.status === "overdue").length} invoices awaiting payment`}
        />
        <Kpi
          label="Collected"
          value={money(sum(["paid"]))}
          hint="Across all paid invoices"
        />
        <Kpi
          label="Overdue"
          value={money(sum(["overdue"]))}
          hint={
            overdue.length
              ? `${overdue.length} need a nudge`
              : "Nothing overdue"
          }
          tone={overdue.length ? "warn" : undefined}
        />
      </div>

      <div className="mt-8 grid gap-6 lg:grid-cols-[1.6fr_1fr]">
        <Card>
          <div className="flex items-center justify-between border-b border-line px-5 py-4">
            <h2 className="font-medium">Recent invoices</h2>
            <Link
              href="/dashboard/invoices"
              className="text-sm text-brand hover:underline"
            >
              View all
            </Link>
          </div>
          <ul className="divide-y divide-line">
            {[...invoices]
              .sort(byNewest)
              .slice(0, 5)
              .map((i) => (
                <li
                  key={i.id}
                  className="flex items-center justify-between px-5 py-3 text-sm"
                >
                  <div className="min-w-0">
                    <p className="truncate font-medium">
                      {clientName(i.clientId)}
                    </p>
                    <p className="text-xs text-muted">
                      <span className="font-mono">{i.number}</span> · due{" "}
                      {shortDate(i.dueOn)}
                    </p>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="font-medium tabular-nums">
                      {money(i.amount)}
                    </span>
                    <StatusBadge status={i.status} />
                  </div>
                </li>
              ))}
          </ul>
        </Card>

        <Card className="p-5">
          <h2 className="font-medium">Account security</h2>
          <p className="mt-1.5 text-sm leading-6 text-muted">
            Invoices hold your clients&apos; billing details. Add a second step
            to sign-in so a leaked password isn&apos;t enough.
          </p>
          <Link
            href="/dashboard/settings"
            className="mt-4 inline-block text-sm font-medium text-brand hover:underline"
          >
            Set up two-factor authentication →
          </Link>
          <div className="mt-6 border-t border-line pt-4 text-sm">
            <p className="text-muted">Clients</p>
            <p className="mt-1 text-xl font-semibold">{clients.length}</p>
          </div>
        </Card>
      </div>
    </>
  );
}

function Kpi({
  label,
  value,
  hint,
  tone,
}: {
  label: string;
  value: string;
  hint: string;
  tone?: "warn";
}) {
  return (
    <Card className="p-5">
      <p className="text-sm text-muted">{label}</p>
      <p
        className={`mt-2 text-2xl font-semibold tracking-tight tabular-nums ${tone === "warn" ? "text-rose-700" : ""}`}
      >
        {value}
      </p>
      <p className="mt-1 text-xs text-muted">{hint}</p>
    </Card>
  );
}
