"use client";

import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, Search, ShieldAlert, Trash2 } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Dialog } from "@/components/ui/Dialog";
import { EmptyState } from "@/components/ui/EmptyState";
import { RiskBadge } from "@/components/ui/Badge";
import {
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
} from "@/components/ui/Table";
import {
  deleteRiskUser,
  errorText,
  fetchRiskChecks,
  reportTakeover,
  type RiskCheckEntry,
  type RiskCheckOutcome,
  type RiskCheckPage,
} from "@/lib/api";
import { useToast } from "@/lib/toast";
import { cn } from "@/lib/cn";
import { filterInputClass, useDebounced } from "./AuditLogTable";

const SIGNALS: Record<string, string> = {
  new_device: "New device",
  impossible_travel: "Impossible travel",
  unusual_hour: "Unusual hour",
  failed_attempts: "Wrong passwords before",
  many_addresses: "Many addresses",
  long_inactive: "Away for long",
};
const OUTCOMES: Record<RiskCheckOutcome, string> = {
  completed: "Signed in",
  challenge_passed: "Passed your check",
  challenge_failed: "Failed your check",
  account_takeover: "Takeover",
};
const NO_SCORE: Record<string, string> = {
  no_history: "No history yet",
  engine_unavailable: "Not available",
};

const formatTime = (value: string) =>
  new Date(value).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

const iconButton =
  "rounded-[var(--radius-sm)] p-2 text-[var(--color-text-secondary)] hover:bg-[var(--color-danger)]/10 hover:text-[var(--color-danger)]";

/** What a button in the list asks about before it does anything. */
interface Pending {
  action: "takeover" | "delete";
  entry: RiskCheckEntry;
}

export function RiskCheckTable({
  hideWhenEmpty,
  onChange,
}: {
  /** Nothing in the last 30 days: the page shows how to start instead. */
  hideWhenEmpty: boolean;
  onChange: () => Promise<void>;
}) {
  const { toast } = useToast();
  const [user, setUser] = useState("");
  const [minScore, setMinScore] = useState("");
  const [outcome, setOutcome] = useState("");
  const [page, setPage] = useState(1);
  const [data, setData] = useState<RiskCheckPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [busy, setBusy] = useState(false);

  const search = useDebounced(user.trim(), 300);
  const filtered = Boolean(search || minScore || outcome);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(await fetchRiskChecks({ user: search, minScore, outcome }, page));
      setError(null);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setLoading(false);
    }
  }, [search, minScore, outcome, page]);
  useEffect(() => {
    void load();
  }, [load]);

  const confirm = async () => {
    if (!pending) return;
    const { action, entry } = pending;
    setBusy(true);
    try {
      if (action === "takeover") await reportTakeover(entry.id);
      else await deleteRiskUser(entry.userId);
      toast({
        variant: "success",
        title: action === "takeover" ? "Takeover reported" : "Data deleted",
      });
      setPending(null);
      if (action === "delete" && page > 1) setPage(1);
      else await load();
      await onChange();
    } catch (err) {
      toast({ variant: "danger", title: errorText(err) });
    } finally {
      setBusy(false);
    }
  };

  if (hideWhenEmpty && !filtered && !data?.total) return null;

  const filter =
    (set: (value: string) => void) =>
    (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
      set(e.target.value);
      setPage(1);
    };

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-3">
        <input
          type="search"
          value={user}
          onChange={filter(setUser)}
          placeholder="User ID starts with"
          aria-label="Filter by user ID"
          className={filterInputClass}
        />
        <select
          value={minScore}
          onChange={filter(setMinScore)}
          aria-label="Lowest score"
          className={filterInputClass}
        >
          <option value="">Any score</option>
          {["0.3", "0.5", "0.7", "0.9"].map((score) => (
            <option key={score} value={score}>
              {score} or more
            </option>
          ))}
        </select>
        <select
          value={outcome}
          onChange={filter(setOutcome)}
          aria-label="Outcome"
          className={filterInputClass}
        >
          <option value="">Any outcome</option>
          {Object.entries(OUTCOMES).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
          <option value="none">No outcome yet</option>
        </select>
      </div>

      {error && (
        <Card>
          <EmptyState
            icon={<AlertTriangle />}
            title="Couldn't load the checks"
            description={error}
            action={
              <Button variant="secondary" size="sm" onClick={() => void load()}>
                Try again
              </Button>
            }
          />
        </Card>
      )}

      {!error && data?.total === 0 && (
        <Card>
          <EmptyState
            icon={<Search />}
            title={filtered ? "No matching checks" : "No checks"}
            description={filtered ? "Try other filters." : undefined}
          />
        </Card>
      )}

      {!error && data && data.total > 0 && (
        <div
          aria-busy={loading}
          className={cn(
            "space-y-4 transition-opacity",
            loading && "opacity-50"
          )}
        >
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Time</TableHead>
                <TableHead>User ID</TableHead>
                <TableHead>Score</TableHead>
                <TableHead>Unusual</TableHead>
                <TableHead>Outcome</TableHead>
                <TableHead>IP address</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.entries.map((entry) => (
                <TableRow key={entry.id}>
                  <TableCell className="text-data whitespace-nowrap text-xs">
                    {formatTime(entry.createdAt)}
                  </TableCell>
                  <TableCell
                    className="text-data max-w-48 truncate text-xs"
                    title={entry.userId}
                  >
                    {entry.userId}
                  </TableCell>
                  <TableCell className="whitespace-nowrap">
                    {entry.score === null ? (
                      <span className="text-caption">
                        {NO_SCORE[entry.status] ?? "—"}
                      </span>
                    ) : (
                      <RiskBadge score={entry.score} />
                    )}
                  </TableCell>
                  <TableCell className="min-w-40">
                    {entry.signals.map((s) => SIGNALS[s] ?? s).join(", ") || (
                      <span className="text-caption">—</span>
                    )}
                  </TableCell>
                  <TableCell
                    className={cn(
                      "whitespace-nowrap",
                      entry.outcome === "account_takeover" &&
                        "text-[var(--color-danger)]"
                    )}
                  >
                    {entry.outcome ? (
                      OUTCOMES[entry.outcome]
                    ) : (
                      <span className="text-caption">—</span>
                    )}
                  </TableCell>
                  <TableCell className="text-data text-xs">
                    {entry.ipAddress}
                  </TableCell>
                  <TableCell className="text-right whitespace-nowrap">
                    {entry.outcome !== "account_takeover" && (
                      <button
                        type="button"
                        onClick={() =>
                          setPending({ action: "takeover", entry })
                        }
                        aria-label={`This wasn't ${entry.userId}`}
                        title="This wasn't the user"
                        className={iconButton}
                      >
                        <ShieldAlert className="h-4 w-4" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setPending({ action: "delete", entry })}
                      aria-label={`Delete the data of ${entry.userId}`}
                      title="Delete this user's data"
                      className={iconButton}
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <div className="flex items-center justify-between">
            <p className="text-caption">
              {data.totalPages > 1
                ? `Page ${data.page} of ${data.totalPages} · `
                : ""}
              {data.total.toLocaleString("en-US")} check
              {data.total === 1 ? "" : "s"}
            </p>
            {data.totalPages > 1 && (
              <div className="flex gap-2">
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={loading || page <= 1}
                  onClick={() => setPage((p) => p - 1)}
                >
                  Previous
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={loading || page >= data.totalPages}
                  onClick={() => setPage((p) => p + 1)}
                >
                  Next
                </Button>
              </div>
            )}
          </div>
        </div>
      )}

      <Dialog
        open={pending !== null}
        onOpenChange={(open) => !open && setPending(null)}
        title={
          pending?.action === "delete"
            ? "Delete this user's data?"
            : "Report a takeover?"
        }
        description={
          pending?.action === "delete"
            ? `This permanently deletes every risk check of ${pending.entry.userId}, and with them what we know about their usual sign-ins. Your own user account stays. This can't be undone.`
            : pending
              ? `Someone else signed in as ${pending.entry.userId}. We forget the device of this sign-in, so it counts as new next time. Ending their session and resetting the password is up to your app. This can't be undone.`
              : undefined
        }
      >
        <div className="flex justify-end gap-2 pt-2">
          <Button
            variant="ghost"
            onClick={() => setPending(null)}
            disabled={busy}
          >
            Cancel
          </Button>
          <Button
            variant="danger"
            onClick={() => void confirm()}
            disabled={busy}
          >
            {pending?.action === "delete" ? "Delete data" : "Report takeover"}
          </Button>
        </div>
      </Dialog>
    </div>
  );
}
