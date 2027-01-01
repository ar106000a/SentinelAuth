"use client";

import { usePathname } from "next/navigation";
import { type MouseEvent, type ReactNode } from "react";
import { useNavigation } from "@/lib/navigation";
import { cn } from "@/lib/cn";

interface NavLinkProps {
  href: string;
  icon: ReactNode;
  children: ReactNode;
  /** Called on a plain click, e.g. to close the small-screen menu. */
  onNavigate?: () => void;
}

export function NavLink({ href, icon, children, onNavigate }: NavLinkProps) {
  const pathname = usePathname();
  const { navigate } = useNavigation();
  // "/app" is the overview, and also the start of every other page's path.
  const isActive =
    pathname === href || (href !== "/app" && pathname.startsWith(`${href}/`));

  const handleClick = (e: MouseEvent<HTMLAnchorElement>) => {
    // Let the browser handle it natively for new-tab / new-window clicks —
    // only intercept a plain left click.
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) {
      return;
    }
    e.preventDefault();
    onNavigate?.();
    navigate(href);
  };

  return (
    <a
      href={href}
      onClick={handleClick}
      aria-current={isActive ? "page" : undefined}
      className={cn(
        "flex h-11 items-center gap-2.5 rounded-[var(--radius-sm)] px-2 text-sm font-medium transition-colors lg:h-[2.125rem]",
        isActive
          ? "bg-[var(--color-surface-raised)] text-[var(--color-text-primary)]"
          : "text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text-primary)]"
      )}
    >
      <span className="[&>svg]:h-4 [&>svg]:w-4" aria-hidden="true">
        {icon}
      </span>
      {children}
    </a>
  );
}
