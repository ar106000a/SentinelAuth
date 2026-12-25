"use client";

import { useEffect, useRef } from "react";
import { Menu, X } from "lucide-react";
import type { PlanSummary } from "@/lib/api";
import { PlanCard } from "./PlanCard";
import { MainNav, Wordmark } from "./Sidebar";

const iconButton =
  "flex h-10 w-10 shrink-0 items-center justify-center rounded-[var(--radius-sm)] text-[var(--color-text-secondary)] transition-colors hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text-primary)]";

/**
 * The menu button and drawer shown below the `lg` breakpoint. A native
 * <dialog> keeps focus inside, closes on Escape and returns focus to the
 * button.
 */
export function MobileNav({
  plan,
  isOwner,
}: {
  plan: PlanSummary;
  isOwner: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const close = () => ref.current?.close();

  // A drawer left open while the window grows would cover the sidebar.
  useEffect(() => {
    const wide = window.matchMedia("(min-width: 64rem)");
    const onChange = () => wide.matches && ref.current?.close();
    wide.addEventListener("change", onChange);
    return () => wide.removeEventListener("change", onChange);
  }, []);

  return (
    <div className="lg:hidden">
      <button
        type="button"
        aria-label="Open menu"
        aria-haspopup="dialog"
        onClick={() => ref.current?.showModal()}
        className={iconButton}
      >
        <Menu className="h-5 w-5" aria-hidden="true" />
      </button>
      <dialog
        ref={ref}
        aria-label="Menu"
        // The dialog itself is only hit on its backdrop.
        onClick={(e) => e.target === ref.current && close()}
        className="m-0 h-dvh max-h-none w-72 max-w-[85vw] border-r border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-text-primary)] backdrop:bg-black/60"
      >
        <div className="flex h-full flex-col">
          <div className="flex h-14 shrink-0 items-center justify-between pl-4 pr-2">
            <Wordmark />
            <button
              type="button"
              aria-label="Close menu"
              onClick={close}
              className={iconButton}
            >
              <X className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>
          <MainNav isOwner={isOwner} onNavigate={close} />
          <PlanCard plan={plan} onNavigate={close} />
        </div>
      </dialog>
    </div>
  );
}
