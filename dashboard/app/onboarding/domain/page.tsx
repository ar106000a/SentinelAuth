import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { requireDashboardSession } from "@/lib/dashboard-session";
import { DomainOnboarding } from "@/components/app/DomainOnboarding";

export const metadata: Metadata = { title: "Custom domain · SentinelAuth" };

export default async function OnboardingDomainPage() {
  const session = await requireDashboardSession();
  // A new domain needs Pro once the beta is over, so there is nothing to set up.
  if (session.plan.id === "free" && session.plan.phase === "live") {
    redirect("/app");
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-title">Set up your custom domain</h1>
        <p className="text-body mt-2 text-[var(--color-text-secondary)]">
          Use a subdomain such as <code>auth.acme.com</code> if you want to keep
          refresh tokens in first-party HttpOnly cookies. This is optional: you
          can do it later in Settings.
        </p>
      </div>
      <DomainOnboarding tenantId={session.tenantId} />
    </div>
  );
}
