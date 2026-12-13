"use client";

import { SentinelAuthLogoutButton } from "@sentinelauth/react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, type ReactNode } from "react";
import { Logo } from "../components/Logo";
import { SecuredBy } from "../components/SecuredBy";
import { useSession } from "../lib/session";

const nav = [
  { href: "/dashboard", label: "Overview" },
  { href: "/dashboard/invoices", label: "Invoices" },
  { href: "/dashboard/clients", label: "Clients" },
  { href: "/dashboard/settings", label: "Settings" },
];

/**
 * Client-side route guard. SentinelAuth restores the session before
 * `status` leaves "loading"; anyone without one is sent to sign in. When
 * the session ends while the app is open (sign-out in another tab, refresh
 * token expired), the SDK's events flip `status` and this redirects too.
 *
 * Note: a client-side guard is a UX convenience, not access control. Your
 * API must verify the access token on every request.
 */
export default function DashboardLayout({ children }: { children: ReactNode }) {
  const { status, user, endedReason } = useSession();
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    if (status === "unauthenticated") {
      router.replace(endedReason ? `/login?flash=${endedReason}` : "/login");
    }
  }, [status, endedReason, router]);

  if (status !== "authenticated" || !user) {
    return (
      <div className="grid min-h-screen place-items-center">
        <div className="flex items-center gap-3 text-sm text-muted">
          <span className="h-4 w-4 animate-spin rounded-full border-2 border-brand border-t-transparent" />
          Restoring your session…
        </div>
      </div>
    );
  }

  const initials = user.email.slice(0, 2).toUpperCase();

  return (
    <div className="min-h-screen lg:grid lg:grid-cols-[240px_1fr]">
      <aside className="flex flex-col border-r border-line bg-white px-4 py-5 lg:sticky lg:top-0 lg:h-screen">
        <div className="px-2">
          <Logo href="/dashboard" />
        </div>
        <nav className="mt-8 flex gap-1 overflow-x-auto lg:flex-col">
          {nav.map((item) => {
            const active = item.href === "/dashboard" ? pathname === item.href : pathname.startsWith(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
                  active ? "bg-brand-soft/70 text-brand-strong" : "text-stone-600 hover:bg-stone-100 hover:text-foreground"
                }`}
              >
                {item.label}
              </Link>
            );
          })}
        </nav>

        <div className="mt-auto hidden border-t border-line pt-4 lg:block">
          <div className="flex items-center gap-3 px-2">
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-brand text-xs font-semibold text-white">
              {initials}
            </span>
            <div className="min-w-0">
              <p className="truncate text-sm font-medium">{user.email}</p>
              <p className="text-xs text-muted">{user.isVerified ? "Verified email" : "Email not verified"}</p>
            </div>
          </div>
          <div className="sentinel-theme sentinel-theme-quiet mt-4 px-2">
            <SentinelAuthLogoutButton />
          </div>
          <SecuredBy className="mt-4 px-2" />
        </div>
      </aside>

      <div className="min-w-0">
        <div className="flex items-center justify-between border-b border-line bg-white px-6 py-3 lg:hidden">
          <span className="truncate text-sm text-muted">{user.email}</span>
          <div className="sentinel-theme sentinel-theme-quiet">
            <SentinelAuthLogoutButton />
          </div>
        </div>
        <main className="mx-auto max-w-5xl px-6 py-10">{children}</main>
      </div>
    </div>
  );
}
