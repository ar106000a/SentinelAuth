"use client";

import {
  RequireAuth,
  SentinelAuthLogoutButton,
  useAuth,
} from "@sentinelauth/react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, type ReactNode } from "react";
import { Logo } from "../components/Logo";
import { SecuredBy } from "../components/SecuredBy";

const nav = [
  { href: "/dashboard", label: "Overview" },
  { href: "/dashboard/invoices", label: "Invoices" },
  { href: "/dashboard/clients", label: "Clients" },
  { href: "/dashboard/settings", label: "Settings" },
];

// The sidebar's sign-out button: a quieter variant of the brand theme.
const quietButton = {
  variables: {
    primaryColor: "#f5f5f4",
    primaryHoverColor: "#e7e5e4",
    buttonTextColor: "#1c1917",
    borderRadius: "8px",
  },
};

/**
 * <RequireAuth> waits for SentinelAuth to restore the session, then shows
 * the dashboard or sends the visitor to sign in. It also reacts when the
 * session ends while the page is open (sign-out in another tab, expiry).
 *
 * A client-side guard is a UX convenience, not access control: your API
 * must verify the access token on every request.
 */
export default function DashboardLayout({ children }: { children: ReactNode }) {
  const router = useRouter();
  // Pick the notice for the login page: signed out here, session ended
  // while open (expiry, other tab), or simply never signed in.
  const signingOut = useRef(false);
  const hadSession = useRef(false);

  return (
    <RequireAuth
      fallback={<Restoring />}
      onUnauthenticated={() => {
        const flash = signingOut.current
          ? "signed-out"
          : hadSession.current
            ? "expired"
            : null;
        router.replace(flash ? `/login?flash=${flash}` : "/login");
      }}
    >
      <Shell
        onMount={() => {
          hadSession.current = true;
        }}
        onSignOut={() => {
          signingOut.current = true;
        }}
      >
        {children}
      </Shell>
    </RequireAuth>
  );
}

function Restoring() {
  return (
    <div className="grid min-h-screen place-items-center">
      <div className="flex items-center gap-3 text-sm text-muted">
        <span className="h-4 w-4 animate-spin rounded-full border-2 border-brand border-t-transparent" />
        Restoring your session…
      </div>
    </div>
  );
}

function Shell({
  children,
  onMount,
  onSignOut,
}: {
  children: ReactNode;
  onMount: () => void;
  onSignOut: () => void;
}) {
  const { user } = useAuth();
  const pathname = usePathname();
  useEffect(() => {
    onMount();
  }, [onMount]);
  if (!user) return null;
  const initials = user.email.slice(0, 2).toUpperCase();
  const signOut = (
    <SentinelAuthLogoutButton
      label="Sign out"
      appearance={quietButton}
      onSuccess={onSignOut}
    />
  );

  return (
    <div className="min-h-screen lg:grid lg:grid-cols-[240px_1fr]">
      <aside className="flex flex-col border-r border-line bg-white px-4 py-5 lg:sticky lg:top-0 lg:h-screen">
        <div className="px-2">
          <Logo href="/dashboard" />
        </div>
        <nav className="mt-8 flex gap-1 overflow-x-auto lg:flex-col">
          {nav.map((item) => {
            const active =
              item.href === "/dashboard"
                ? pathname === item.href
                : pathname.startsWith(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
                  active
                    ? "bg-brand-soft/70 text-brand-strong"
                    : "text-stone-600 hover:bg-stone-100 hover:text-foreground"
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
              <p className="text-xs text-muted">
                {user.isVerified ? "Verified email" : "Email not verified"}
              </p>
            </div>
          </div>
          <div className="mt-4 px-2">{signOut}</div>
          <SecuredBy className="mt-4 px-2" />
        </div>
      </aside>

      <div className="min-w-0">
        <div className="flex items-center justify-between border-b border-line bg-white px-6 py-3 lg:hidden">
          <span className="truncate text-sm text-muted">{user.email}</span>
          {signOut}
        </div>
        <main className="mx-auto max-w-5xl px-6 py-10">{children}</main>
      </div>
    </div>
  );
}
