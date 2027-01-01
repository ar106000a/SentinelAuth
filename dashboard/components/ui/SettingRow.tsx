import type { ReactNode } from "react";
import { Button } from "@/components/ui/Button";
import { Skeleton } from "@/components/ui/Skeleton";
import { cn } from "@/lib/cn";

export interface SettingRowProps {
  title: string;
  /** Next to the title, such as a plan or a status. */
  badge?: ReactNode;
  description?: ReactNode;
  /** Makes the title the label of that field. */
  htmlFor?: string;
  id?: string;
  className?: string;
  children: ReactNode;
}

/** One setting: what it does on the left, its control on the right. */
export function SettingRow({
  title,
  badge,
  description,
  htmlFor,
  id,
  className,
  children,
}: SettingRowProps) {
  return (
    <section
      id={id}
      className={cn(
        "grid scroll-mt-20 gap-x-12 gap-y-4 border-t border-[var(--color-border)] p-5 first:border-t-0 lg:grid-cols-[minmax(0,19rem)_minmax(0,1fr)]",
        className
      )}
    >
      <div>
        <h2 className="text-body flex flex-wrap items-center gap-2 font-semibold">
          {htmlFor ? <label htmlFor={htmlFor}>{title}</label> : title}
          {badge}
        </h2>
        {description && (
          <div className="text-caption mt-1 max-w-prose">{description}</div>
        )}
      </div>
      <div className="min-w-0 max-w-xl">{children}</div>
    </section>
  );
}

export function SettingRowSkeleton() {
  return (
    <div
      role="status"
      aria-label="Loading setting"
      className="space-y-3 border-t border-[var(--color-border)] p-5 first:border-t-0"
    >
      <Skeleton className="h-4 w-40" />
      <Skeleton className="h-4 w-72 max-w-full" />
    </div>
  );
}

export function SettingRowError({
  title,
  onRetry,
}: {
  title: string;
  onRetry: () => void;
}) {
  return (
    <SettingRow title={title}>
      <div role="alert" className="flex flex-wrap items-center gap-3">
        <p className="text-body">Couldn&apos;t load this setting.</p>
        <Button variant="secondary" size="sm" onClick={onRetry}>
          Try again
        </Button>
      </div>
    </SettingRow>
  );
}
