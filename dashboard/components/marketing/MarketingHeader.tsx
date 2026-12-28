import Link from "next/link";
import { LogoMark } from "@/components/brand/LogoMark";
import { buttonVariants } from "@/components/ui/Button";
import { ThemeSwitch } from "@/components/ui/ThemeSwitch";
import { MobileNav } from "@/components/marketing/MobileNav";
import { sessionCookieHeader } from "@/lib/session-cookie";
import { API_URL, DASHBOARD_URL } from "@/lib/env";

const NAV_LINKS = [
  { href: "/#features", label: "Features" },
  { href: "/#how-it-works", label: "How it works" },
  { href: "/quickstart", label: "Quickstart" },
  { href: "/pricing", label: "Pricing" },
  { href: "/#security", label: "Security" },
];

export async function MarketingHeader() {
  const sessionCookie = await sessionCookieHeader();

  let authenticated = false;
  if (sessionCookie) {
    try {
      const res = await fetch(`${API_URL}/dashboard/me`, {
        headers: { Cookie: sessionCookie },
        cache: "no-store",
      });
      const body = await res.json();
      if (body?.success) authenticated = true;
    } catch {
      authenticated = false;
    }
  }

  return (
    <header className="sticky top-0 z-20 border-b border-[var(--color-border)] bg-[var(--color-base)]/80 backdrop-blur">
      <div className="relative mx-auto flex h-16 max-w-6xl items-center justify-between px-6">
        <Link
          href="/"
          className="text-display-md flex shrink-0 items-center gap-2.5"
        >
          <LogoMark className="h-7 w-7" />
          SentinelAuth
        </Link>

        <nav className="hidden items-center gap-6 md:flex">
          {NAV_LINKS.map((link) => (
            <a
              key={link.href}
              href={link.href}
              className="text-body text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]"
            >
              {link.label}
            </a>
          ))}
        </nav>

        <div className="flex items-center gap-1 md:gap-3">
          <ThemeSwitch />
          <div className="hidden items-center gap-3 md:flex">
            <Link
              href={`${DASHBOARD_URL}${authenticated ? "/app" : "/login"}`}
              className="text-body text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]"
            >
              {authenticated ? "Dashboard" : "Sign in"}
            </Link>
            <Link
              href={`${DASHBOARD_URL}/register`}
              className={buttonVariants({ variant: "primary", size: "sm" })}
            >
              Get started
            </Link>
          </div>
          <MobileNav />
        </div>
      </div>
    </header>
  );
}
