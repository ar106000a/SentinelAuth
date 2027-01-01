import type { Metadata } from "next";
import { OverviewAnalytics } from "@/components/app/OverviewAnalytics";
import { requireDashboardSession } from "@/lib/dashboard-session";

export const metadata: Metadata = { title: "Overview · SentinelAuth" };

export default async function OverviewPage() {
  const { settings } = await requireDashboardSession();
  return <OverviewAnalytics failOpen={settings.failOpen} />;
}
