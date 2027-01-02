import {
  BookOpen,
  Gauge,
  KeyRound,
  LayoutDashboard,
  LifeBuoy,
  Radar,
  ScrollText,
  Settings,
  Store,
  Users,
  Webhook,
} from "lucide-react";
import { NavLink } from "./NavLink";
import { PlanCard } from "./PlanCard";
import type { PlanSummary } from "@/lib/api";
import { LogoMark } from "@/components/brand/LogoMark";
import { DOCS_URL } from "@/lib/env";

/**
 * What happens in the app first, then how it is set up. No tenant switcher: a
 * dashboard session is scoped to exactly one tenant (`GET /dashboard/me`
 * returns a single tenantId/tenantName), so there's nothing to switch between.
 */
const NAV_GROUPS = [
  [
    { href: "/app", label: "Overview", icon: <LayoutDashboard /> },
    { href: "/app/users", label: "Users", icon: <Users /> },
    { href: "/app/audit-logs", label: "Audit logs", icon: <ScrollText /> },
    { href: "/app/risk-check", label: "Risk check", icon: <Radar /> },
  ],
  [
    { href: "/app/api-keys", label: "API keys", icon: <KeyRound /> },
    { href: "/app/webhooks", label: "Webhooks", icon: <Webhook /> },
    { href: "/app/settings", label: "Settings", icon: <Settings /> },
    { href: "/app/usage", label: "Usage and plan", icon: <Gauge /> },
  ],
];
const OWNER_ITEM = { href: "/app/owner", label: "Owner", icon: <Store /> };
const HELP_ITEMS = [
  { href: DOCS_URL, label: "Docs", icon: <BookOpen /> },
  { href: "/contact", label: "Support", icon: <LifeBuoy /> },
];

export function Wordmark() {
  return (
    <span className="flex items-center gap-2 font-display text-[1rem] font-semibold tracking-[-0.01em] text-[var(--color-text-primary)]">
      <LogoMark className="h-[1.375rem] w-[1.375rem]" />
      SentinelAuth
    </span>
  );
}

interface MainNavProps {
  plan: PlanSummary;
  isOwner: boolean;
  onNavigate?: () => void;
}

/** Everything under the logo, shared by the sidebar and the phone's drawer. */
export function MainNav({ plan, isOwner, onNavigate }: MainNavProps) {
  const link = (item: (typeof HELP_ITEMS)[number]) => (
    <li key={item.href}>
      <NavLink href={item.href} icon={item.icon} onNavigate={onNavigate}>
        {item.label}
      </NavLink>
    </li>
  );
  const [activity, setup] = NAV_GROUPS;
  return (
    <div className="flex flex-1 flex-col overflow-y-auto px-3 pb-3">
      <nav aria-label="Main">
        <ul className="space-y-0.5 py-2">{activity.map(link)}</ul>
        <ul className="space-y-0.5 border-t border-[var(--color-border)] py-2">
          {(isOwner ? [...setup, OWNER_ITEM] : setup).map(link)}
        </ul>
      </nav>
      <div className="mt-auto pt-4">
        <ul aria-label="Help" className="space-y-0.5">
          {HELP_ITEMS.map(link)}
        </ul>
        <PlanCard plan={plan} onNavigate={onNavigate} />
      </div>
    </div>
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
    <aside className="sticky top-0 hidden h-dvh w-56 shrink-0 flex-col border-r border-[var(--color-border)] bg-[var(--color-surface)] lg:flex">
      <div className="flex h-[3.375rem] shrink-0 items-center px-5">
        <Wordmark />
      </div>
      <MainNav plan={plan} isOwner={isOwner} />
    </aside>
  );
}
