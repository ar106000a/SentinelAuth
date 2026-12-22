import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

/** A small label on plans and Pro features. `solid` is the one to notice. */
export function PlanBadge({
  children,
  solid = false,
  className,
}: {
  children: ReactNode;
  solid?: boolean;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center whitespace-nowrap rounded-[var(--radius-full)] px-2 py-0.5 text-xs font-medium",
        solid
          ? "bg-[var(--color-text-primary)] text-[var(--color-base)]"
          : "border border-[var(--color-border-strong)] text-[var(--color-text-secondary)]",
        className
      )}
    >
      {children}
    </span>
  );
}
