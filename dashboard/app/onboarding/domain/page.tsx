import { redirect } from "next/navigation";
import { requireDashboardSession } from "@/lib/dashboard-session";
import { DomainOnboarding } from "@/components/app/DomainOnboarding";

export default async function OnboardingDomainPage() {
  const session = await requireDashboardSession();
  // A new domain needs Pro once the beta is over, so there is nothing to set up.
  if (session.plan.id === "free" && session.plan.phase === "live") {
    redirect("/app");
  }

  return (
    <div className="mx-auto max-w-2xl space-y-6 px-4 py-12">
      <div className="space-y-1">
        <h1 className="text-display-xl">Set up your custom domain</h1>
        <p className="text-caption text-[var(--color-text-secondary)]">
          Optional step — you can configure this later in Settings.
        </p>
      </div>
      <DomainOnboarding tenantId={session.tenantId} />
    </div>
  );
}
