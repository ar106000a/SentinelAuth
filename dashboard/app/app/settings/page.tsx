import type { Metadata } from "next";
import { requireDashboardSession } from "@/lib/dashboard-session";
import { AppDetailsCard } from "@/components/app/AppDetailsCard";
import { SettingsForm } from "@/components/app/SettingsForm";
import { GoogleSignInCard } from "@/components/app/GoogleSignInCard";
import { BotCheckCard } from "@/components/app/BotCheckCard";
import { MobileAppsCard } from "@/components/app/MobileAppsCard";
import { TwoFactorCard } from "@/components/app/TwoFactorCard";

export const metadata: Metadata = { title: "Settings · SentinelAuth" };

export default async function SettingsPage() {
  const { tenantId, tenantName, settings, plan } =
    await requireDashboardSession();

  return (
    <div className="max-w-3xl space-y-6">
      <h1 className="text-display-xl">Settings</h1>
      <AppDetailsCard tenantId={tenantId} initialName={tenantName} />
      <SettingsForm
        plan={plan}
        initialRiskThreshold={settings.riskThreshold}
        initialFailOpen={settings.failOpen}
      />
      <MobileAppsCard />
      <GoogleSignInCard />
      <BotCheckCard />
      <TwoFactorCard />
    </div>
  );
}
