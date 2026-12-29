import {
  LayoutDashboard,
  Users,
  ScrollText,
  KeyRound,
  Gauge,
  Settings,
  Store,
  Radar,
} from "lucide-react";
import { NavLink } from "./NavLink";
import { PlanCard } from "./PlanCard";
import type { PlanSummary } from "@/lib/api";
import { LogoMark } from "@/components/brand/LogoMark";

/**
 * One nav item per real /dashboard/* endpoint in API_IMPLEMENTATION_DETAILS.md —
 * Overview, Users, Audit Logs, Risk check, API Keys, Usage, Settings. No tenant switcher: a
 * dashboard session is scoped to exactly one tenant (`GET /dashboard/me`
 * returns a single tenantId/tenantName), so there's nothing to switch
 * between.
 */
const NAV_ITEMS = [
  { href: "/app", label: "Overview", icon: <LayoutDashboard /> },
  { href: "/app/users", label: "Users", icon: <Users /> },
  { href: "/app/audit-logs", label: "Audit logs", icon: <ScrollText /> },
  { href: "/app/risk-check", label: "Risk check", icon: <Radar /> },
  { href: "/app/api-keys", label: "API keys", icon: <KeyRound /> },
  { href: "/app/usage", label: "Usage", icon: <Gauge /> },
  { href: "/app/settings", label: "Settings", icon: <Settings /> },
];

export function Wordmark() {
  return (
    <span className="text-display-md flex items-center gap-2.5 text-[var(--color-text-primary)]">
      <LogoMark className="h-6 w-6" />
      SentinelAuth
    </span>
  );
}

/** The menu itself, shared by the sidebar and the small-screen drawer. */
export function MainNav({
  isOwner,
  onNavigate,
}: {
  isOwner: boolean;
  onNavigate?: () => void;
}) {
  const items = isOwner
    ? [...NAV_ITEMS, { href: "/app/owner", label: "Owner", icon: <Store /> }]
    : NAV_ITEMS;
  return (
    <nav
      aria-label="Main"
      className="flex flex-1 flex-col gap-1 overflow-y-auto px-3 py-2"
    >
      {items.map((item) => (
        <NavLink
          key={item.href}
          href={item.href}
          icon={item.icon}
          onNavigate={onNavigate}
        >
          {item.label}
        </NavLink>
      ))}
    </nav>
  );
}

/** Stays in place while the page scrolls. Small screens use MobileNav. */
export function Sidebar({
  plan,
  isOwner,
}: {
  plan: PlanSummary;
  isOwner: boolean;
}) {
  return (
    <aside className="sticky top-0 hidden h-dvh w-60 shrink-0 flex-col border-r border-[var(--color-border)] bg-[var(--color-surface)] lg:flex">
      <div className="flex h-14 shrink-0 items-center px-4">
        <Wordmark />
      </div>
      <MainNav isOwner={isOwner} />
      <PlanCard plan={plan} />
    </aside>
  );
}
