import type { ReactNode } from "react";
import { AlertTriangle } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { Skeleton } from "@/components/ui/Skeleton";
import { cn } from "@/lib/cn";

/** What a list shows before its first rows, and when it has none. */
export function ListSkeleton({ rows = 8 }: { rows?: number }) {
  return (
    <Card role="status" aria-label="Loading list">
      {Array.from({ length: rows }).map((_, i) => (
        <div
          key={i}
          className="flex h-11 items-center gap-8 border-b border-[var(--color-border)] px-4 last:border-0"
        >
          <Skeleton className={cn("h-3.5", i % 3 ? "w-1/3" : "w-1/4")} />
          <Skeleton className="h-3.5 w-16" />
          <Skeleton className="ml-auto h-3.5 w-24" />
        </div>
      ))}
    </Card>
  );
}

/** The outline of a block that isn't here yet. */
export function CardSkeleton({ className }: { className?: string }) {
  return (
    <Card
      role="status"
      aria-label="Loading"
      className={cn("space-y-3.5 p-5", className)}
    >
      <Skeleton className="h-4 w-40" />
      <Skeleton className="h-3.5 w-full max-w-lg" />
      <Skeleton className="h-3.5 w-full max-w-sm" />
    </Card>
  );
}

export function ListError({
  title,
  description,
  onRetry,
}: {
  title: string;
  description: string;
  onRetry: () => void;
}) {
  return (
    <Card role="alert">
      <EmptyState
        icon={<AlertTriangle />}
        title={title}
        description={description}
        action={
          <Button variant="secondary" size="sm" onClick={onRetry}>
            Try again
          </Button>
        }
      />
    </Card>
  );
}

export function ListEmpty(props: {
  icon: ReactNode;
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <Card>
      <EmptyState {...props} />
    </Card>
  );
}

/** Keeps the old rows, dimmed, until the next ones are here. */
export function ListBody({
  loading,
  children,
}: {
  loading: boolean;
  children: ReactNode;
}) {
  return (
    <div
      aria-busy={loading}
      className={cn("space-y-3 transition-opacity", loading && "opacity-50")}
    >
      {children}
    </div>
  );
}
