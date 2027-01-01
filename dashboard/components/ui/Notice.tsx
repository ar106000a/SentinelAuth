import type { HTMLAttributes, ReactNode } from "react";
import { AlertTriangle, Info } from "lucide-react";
import { cn } from "@/lib/cn";

const LOOK = {
  info: "border-[var(--color-border)] [&>svg]:text-[var(--color-text-secondary)]",
  warning:
    "border-[var(--color-warning)]/40 [&>svg]:text-[var(--color-warning)]",
  danger: "border-[var(--color-danger)]/50 [&>svg]:text-[var(--color-danger)]",
};

/** Something to know about the page, above what it is about. */
export function Notice({
  tone = "info",
  className,
  children,
  ...props
}: HTMLAttributes<HTMLDivElement> & {
  tone?: keyof typeof LOOK;
  children: ReactNode;
}) {
  const Icon = tone === "info" ? Info : AlertTriangle;
  return (
    <div
      className={cn(
        "flex gap-3 rounded-[var(--radius-md)] border bg-[var(--color-surface)] px-5 py-3.5",
        LOOK[tone],
        className
      )}
      {...props}
    >
      <Icon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <div className="text-body min-w-0">{children}</div>
    </div>
  );
}
