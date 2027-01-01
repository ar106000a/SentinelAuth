import type { ReactNode } from "react";

/** The top of every dashboard page. */
export function PageHeader({
  title,
  description,
  actions,
}: {
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-3">
      <div className="min-w-0">
        <h1 className="text-title">{title}</h1>
        {description && (
          <p className="text-body mt-1 max-w-2xl text-[var(--color-text-secondary)]">
            {description}
          </p>
        )}
      </div>
      {actions}
    </div>
  );
}
