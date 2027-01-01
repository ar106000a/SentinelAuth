import type { Metadata } from "next";
import { SettingsForm } from "@/components/app/SettingsForm";
import { PageHeader } from "@/components/ui/PageHeader";
import { requireDashboardSession } from "@/lib/dashboard-session";

export const metadata: Metadata = { title: "Settings · SentinelAuth" };

export default async function SettingsPage() {
  const { tenantId, tenantName, plan } = await requireDashboardSession();

  return (
    <div className="space-y-4">
      <PageHeader title="Settings" />
      <SettingsForm tenantId={tenantId} tenantName={tenantName} plan={plan} />
    </div>
  );
}
