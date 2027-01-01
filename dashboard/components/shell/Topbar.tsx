"use client";

import { useState } from "react";
import Link from "next/link";
import { LogOut, Settings } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { Menu } from "@/components/ui/Menu";
import { ThemeSwitch } from "@/components/ui/ThemeSwitch";
import { SignalLine } from "@/components/ui/SignalLine";
import { MobileNav } from "./MobileNav";
import { useNavigation } from "@/lib/navigation";
import { dashboardLogout, type PlanSummary } from "@/lib/api";

interface TopbarProps {
  tenantName: string;
  plan: PlanSummary;
  isOwner: boolean;
}

/** During the beta every app has everything, whatever its plan. */
const planLabel = (plan: PlanSummary) =>
  plan.id === "pro"
    ? "Pro"
    : plan.id === "custom"
      ? "Custom"
      : plan.phase === "live"
        ? "Free"
        : "Free beta";

export function Topbar({ tenantName, plan, isOwner }: TopbarProps) {
  const { isPending, navigate } = useNavigation();
  const [loggingOut, setLoggingOut] = useState(false);

  const handleLogout = async () => {
    setLoggingOut(true);
    try {
      await dashboardLogout();
    } catch {
      // Session may already be gone server-side (expired, revoked elsewhere) —
      // either way the goal is to land on /login, so a failed logout call
      // isn't treated as a blocking error here.
    } finally {
      navigate("/login");
    }
  };

  return (
    <header className="sticky top-0 z-10 bg-[var(--color-base)]">
      {/* Reserves its height whether pending or not, so the layout below never shifts. */}
      <SignalLine
        loading={isPending || loggingOut}
        className={isPending || loggingOut ? undefined : "opacity-0"}
      />
      <div className="flex h-13 items-center justify-between gap-3 border-b border-[var(--color-border)] px-2 sm:px-4 lg:px-8">
        <div className="flex min-w-0 items-center gap-2">
          <MobileNav plan={plan} isOwner={isOwner} />
          <span
            className="truncate text-sm font-medium text-[var(--color-text-primary)]"
            title={tenantName}
          >
            {tenantName}
          </span>
          <Link
            href="/app/usage"
            title="Usage and plan"
            className="group flex h-10 shrink-0 items-center"
          >
            <Badge className="transition-colors group-hover:text-[var(--color-text-primary)]">
              {planLabel(plan)}
            </Badge>
          </Link>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <ThemeSwitch className="lg:h-9 lg:w-9" />
          <Menu
            label="Account menu"
            triggerClassName="group flex h-10 w-10 items-center justify-center rounded-full lg:h-9 lg:w-9"
            trigger={
              <span
                aria-hidden="true"
                className="flex h-[1.875rem] w-[1.875rem] items-center justify-center rounded-full border border-[var(--color-border-strong)] bg-[var(--color-surface-raised)] text-xs font-semibold text-[var(--color-text-primary)] transition-colors group-hover:border-[var(--color-text-secondary)]"
              >
                {[...tenantName.trim()][0]?.toUpperCase() ?? "?"}
              </span>
            }
            header={
              <p className="text-caption break-words">
                Signed in to{" "}
                <span className="font-medium text-[var(--color-text-primary)]">
                  {tenantName}
                </span>
              </p>
            }
            items={[
              {
                label: "Settings",
                icon: <Settings aria-hidden="true" />,
                onSelect: () => navigate("/app/settings"),
              },
              {
                label: loggingOut ? "Logging out…" : "Log out",
                icon: <LogOut aria-hidden="true" />,
                onSelect: () => void handleLogout(),
              },
            ]}
          />
        </div>
      </div>
    </header>
  );
}
