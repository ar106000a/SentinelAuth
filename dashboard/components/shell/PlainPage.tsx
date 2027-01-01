import type { ReactNode } from "react";
import Link from "next/link";
import { LogoMark } from "@/components/brand/LogoMark";
import { ThemeSwitch } from "@/components/ui/ThemeSwitch";
import { cn } from "@/lib/cn";

/**
 * A page with one job and nothing around it: signing in, signing up, the
 * step after it. `wide` is for more than a few fields.
 */
export function PlainPage({
  wide = false,
  children,
}: {
  wide?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="flex min-h-dvh flex-col bg-[var(--color-base)]">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-[var(--radius-sm)] focus:bg-[var(--color-text-primary)] focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-[var(--color-base)]"
      >
        Skip to main content
      </a>
      <header className="flex h-16 items-center justify-between px-4 sm:px-6">
        <Link
          href="/"
          className="flex items-center gap-2.5 font-display text-[1rem] font-semibold tracking-[-0.01em]"
        >
          <LogoMark className="h-6 w-6" />
          SentinelAuth
        </Link>
        <ThemeSwitch />
      </header>
      <main
        id="main-content"
        className={cn(
          "mx-auto flex w-full flex-1 flex-col justify-center px-4 pb-16 pt-8 sm:pb-24",
          wide ? "max-w-xl" : "max-w-[24rem]"
        )}
      >
        {children}
      </main>
      <footer className="text-caption flex justify-center gap-6 px-4 pb-6">
        {[
          ["/", "Home"],
          ["/privacy", "Privacy"],
          ["/terms", "Terms"],
        ].map(([href, label]) => (
          <Link
            key={href}
            href={href}
            className="py-1 hover:text-[var(--color-text-primary)]"
          >
            {label}
          </Link>
        ))}
      </footer>
    </div>
  );
}

/** The title of a plain page, and a line under it. */
export function PlainTitle({
  title,
  children,
}: {
  title: string;
  children?: ReactNode;
}) {
  return (
    <div className="mb-6">
      <h1 className="text-title">{title}</h1>
      {children && (
        <p className="text-body mt-1.5 text-[var(--color-text-secondary)]">
          {children}
        </p>
      )}
    </div>
  );
}

/** "Don't have an account? Sign up", under the form. */
export function PlainLink({
  question,
  href,
  label,
}: {
  question?: string;
  href: string;
  label: string;
}) {
  return (
    <p className="text-body mt-6 text-center text-[var(--color-text-secondary)]">
      {question}{" "}
      <Link
        href={href}
        className="text-[var(--color-text-primary)] underline underline-offset-[3px]"
      >
        {label}
      </Link>
    </p>
  );
}
