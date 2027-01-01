import { Button } from "@/components/ui/Button";

const n = (value: number) => value.toLocaleString("en-US");

/** "1–20 of 623 users", with Previous and Next when there are more pages. */
export function Pager({
  page,
  pageSize,
  shown,
  total,
  totalPages,
  noun,
  loading = false,
  onPage,
}: {
  page: number;
  pageSize: number;
  /** Rows on this page. */
  shown: number;
  total: number;
  totalPages: number;
  noun: [one: string, many: string];
  loading?: boolean;
  onPage: (page: number) => void;
}) {
  const first = (page - 1) * pageSize + 1;
  const what = total === 1 ? noun[0] : noun[1];
  return (
    <div className="flex min-h-8 items-center justify-between gap-3">
      <p className="text-caption tabular-nums" aria-live="polite">
        {totalPages > 1
          ? `${n(first)}\u2013${n(first + shown - 1)} of ${n(total)} ${what}`
          : `${n(total)} ${what}`}
      </p>
      {totalPages > 1 && (
        <div className="flex gap-2">
          <Button
            variant="secondary"
            size="sm"
            disabled={loading || page <= 1}
            onClick={() => onPage(page - 1)}
          >
            Previous
          </Button>
          <Button
            variant="secondary"
            size="sm"
            disabled={loading || page >= totalPages}
            onClick={() => onPage(page + 1)}
          >
            Next
          </Button>
        </div>
      )}
    </div>
  );
}
