"use client";

import { useEffect, type MouseEvent } from "react";
import { Moon, Sun } from "lucide-react";
import { cn } from "@/lib/cn";
import { applyTheme, currentTheme, savedTheme, saveTheme } from "@/lib/theme";

const REVEAL_MS = 650;

/**
 * Switches the theme. The new one opens as a circle from the middle of this
 * button until it covers the page. Browsers without view transitions, and
 * people who asked for less motion, get the new theme at once.
 */
export function ThemeSwitch({ className }: { className?: string }) {
  // A page restored by the Back button, or another tab, may be out of date.
  useEffect(() => {
    const sync = () => {
      if (document.visibilityState === "visible") applyTheme(savedTheme());
    };
    window.addEventListener("pageshow", sync);
    document.addEventListener("visibilitychange", sync);
    return () => {
      window.removeEventListener("pageshow", sync);
      document.removeEventListener("visibilitychange", sync);
    };
  }, []);

  const handleClick = (e: MouseEvent<HTMLButtonElement>) => {
    const next = currentTheme() === "light" ? "dark" : "light";
    const change = () => {
      applyTheme(next);
      saveTheme(next);
    };

    if (
      !document.startViewTransition ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      change();
      return;
    }

    const box = e.currentTarget.getBoundingClientRect();
    const x = box.left + box.width / 2;
    const y = box.top + box.height / 2;
    // As far as the corner furthest away.
    const radius = Math.hypot(
      Math.max(x, window.innerWidth - x),
      Math.max(y, window.innerHeight - y)
    );

    const root = document.documentElement;
    root.dataset.themeSwitching = "";
    const transition = document.startViewTransition(change);
    transition.ready
      .then(() => {
        root.animate(
          {
            clipPath: [
              `circle(0px at ${x}px ${y}px)`,
              `circle(${radius}px at ${x}px ${y}px)`,
            ],
          },
          {
            duration: REVEAL_MS,
            easing: "cubic-bezier(0.4, 0, 0.2, 1)",
            pseudoElement: "::view-transition-new(root)",
          }
        );
      })
      // Skipped by the browser, for example in a hidden tab. The theme has
      // changed all the same.
      .catch(() => {});
    void transition.finished.finally(() => {
      delete root.dataset.themeSwitching;
    });
  };

  return (
    <button
      type="button"
      onClick={handleClick}
      aria-label="Switch between light and dark theme"
      title="Switch theme"
      className={cn(
        "flex h-10 w-10 shrink-0 items-center justify-center rounded-[var(--radius-sm)] text-[var(--color-text-secondary)] transition-colors hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text-primary)]",
        className
      )}
    >
      {/* The icon follows the page's attribute, which the server can't know. */}
      <Sun className="h-4 w-4 light:hidden" aria-hidden="true" />
      <Moon className="hidden h-4 w-4 light:block" aria-hidden="true" />
    </button>
  );
}
