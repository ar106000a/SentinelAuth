import type { Metadata } from "next";
import Link from "next/link";
import { ShieldCheck, ShieldAlert } from "lucide-react";
import { OverviewAnalytics } from "@/components/app/OverviewAnalytics";
import { RiskBadge } from "@/components/ui/Badge";
import { MetricCard } from "@/components/app/MetricCard";
import { requireDashboardSession } from "@/lib/dashboard-session";

export const metadata: Metadata = { title: "Overview · SentinelAuth" };

export default async function OverviewPage() {
  const { settings } = await requireDashboardSession();

  return (
    <div className="space-y-6">
      <h1 className="text-display-xl">Overview</h1>

      <OverviewAnalytics />

      <section className="space-y-4">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-display-md">Protection</h2>
          <Link
            href="/app/settings"
            className="text-caption underline underline-offset-4 hover:text-[var(--color-text-primary)]"
          >
            Change in Settings
          </Link>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <MetricCard
            icon={<ShieldCheck />}
            label="Risk threshold"
            value={<RiskBadge score={settings.riskThreshold} size="lg" />}
            hint="Sign-ins scoring at or above this are challenged with MFA."
          />
          <MetricCard
            icon={settings.failOpen ? <ShieldAlert /> : <ShieldCheck />}
            label="If the risk engine is down"
            value={settings.failOpen ? "Fail open" : "Fail closed"}
            hint={
              settings.failOpen
                ? "Sign-ins are allowed through without a score."
                : "Sign-ins are blocked until it is back."
            }
          />
        </div>
      </section>
    </div>
  );
}
