import { type SelectHTMLAttributes, forwardRef } from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "@/lib/cn";

/** The browser's own select with our look. `className` goes on the wrapper. */
export const Select = forwardRef<
  HTMLSelectElement,
  SelectHTMLAttributes<HTMLSelectElement>
>(({ className, ...props }, ref) => (
  <span className={cn("relative inline-flex min-w-0", className)}>
    <select
      ref={ref}
      className="h-[var(--control-h,2.5rem)] w-full min-w-0 appearance-none truncate rounded-[var(--radius-sm)] border border-[var(--color-border-strong)] bg-[var(--color-field)] pl-3 pr-8 text-sm text-[var(--color-text-primary)] outline-none transition-colors focus-visible:border-[var(--color-focus)] focus-visible:ring-2 focus-visible:ring-[var(--color-focus)]"
      {...props}
    />
    <ChevronDown
      aria-hidden="true"
      className="pointer-events-none absolute right-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--color-text-secondary)]"
    />
  </span>
));
Select.displayName = "Select";
