import type { ReactNode } from "react";
import { Card } from "@/components/ui/Card";
import { cn } from "@/lib/cn";

export interface PanelProps {
  title: string;
  hint?: ReactNode;
  /** The signature line on top. For risk content only, see Card. */
  signal?: boolean;
  /** At the right end of the title. */
  actions?: ReactNode;
  className?: string;
  children: ReactNode;
}

/** A titled block on a dashboard page. Fills its grid cell, so a chart can grow. */
export function Panel({
  title,
  hint,
  signal,
  actions,
  className,
  children,
}: PanelProps) {
  return (
    <Card
      signal={signal}
      className={cn("flex min-w-0 flex-col px-5 py-4", className)}
    >
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h2 className="text-heading">{title}</h2>
          {hint && <p className="text-caption mt-0.5">{hint}</p>}
        </div>
        {actions}
      </div>
      <div className="mt-3 flex flex-1 flex-col">{children}</div>
    </Card>
  );
}
