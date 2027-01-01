"use client";

import { useCallback, useEffect, useState } from "react";
import { ChevronRight, Search } from "lucide-react";
import { Badge, RiskScore } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Dialog } from "@/components/ui/Dialog";
import { Pager } from "@/components/ui/Pager";
import { SearchInput } from "@/components/ui/SearchInput";
import { Select } from "@/components/ui/Select";
import { Detail, SidePanel } from "@/components/ui/SidePanel";
import {
  RowButton,
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
} from "@/components/ui/Table";
import {
  ListBody,
  ListEmpty,
  ListError,
  ListSkeleton,
} from "@/components/app/ListStates";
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
import { formatDateTime, formatExact } from "@/lib/format-time";
import { useDebounced } from "@/lib/use-debounced";

/** The API's page size. */
const PAGE_SIZE = 20;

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

const unusual = (entry: RiskCheckEntry) =>
  entry.signals.map((s) => SIGNALS[s] ?? s).join(", ") || "—";

function Score({ entry }: { entry: RiskCheckEntry }) {
  return entry.score === null ? (
    <span className="text-caption">{NO_SCORE[entry.status] ?? "—"}</span>
  ) : (
    <RiskScore score={entry.score} />
  );
}

function Outcome({ outcome }: { outcome: RiskCheckOutcome | null }) {
  if (!outcome) return <span className="text-caption">None yet</span>;
  if (outcome === "account_takeover")
    return <Badge variant="danger">{OUTCOMES[outcome]}</Badge>;
  return OUTCOMES[outcome];
}

/** What a button in the panel asks about before it does anything. */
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
  const [selected, setSelected] = useState<RiskCheckEntry | null>(null);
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
      setSelected(null);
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
    <section className="space-y-3" aria-labelledby="checks-title">
      <h2 id="checks-title" className="text-heading">
        Checks
      </h2>
      <div className="flex flex-wrap gap-2">
        <SearchInput
          value={user}
          onChange={filter(setUser)}
          placeholder="User ID starts with"
          aria-label="Filter by user ID"
          className="basis-full sm:max-w-80 sm:flex-1 sm:basis-60"
        />
        <Select
          value={minScore}
          onChange={filter(setMinScore)}
          aria-label="Lowest score"
          className="max-sm:flex-1 sm:w-36"
        >
          <option value="">Any score</option>
          {["0.3", "0.5", "0.7", "0.9"].map((score) => (
            <option key={score} value={score}>
              {score} or more
            </option>
          ))}
        </Select>
        <Select
          value={outcome}
          onChange={filter(setOutcome)}
          aria-label="Outcome"
          className="max-sm:flex-1 sm:w-44"
        >
          <option value="">Any outcome</option>
          {Object.entries(OUTCOMES).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
          <option value="none">No outcome yet</option>
        </Select>
      </div>

      {loading && !data && <ListSkeleton />}

      {!loading && error && (
        <ListError
          title="Couldn't load the checks"
          description={error}
          onRetry={() => void load()}
        />
      )}

      {!error && data?.total === 0 && (
        <ListEmpty
          icon={<Search />}
          title={filtered ? "No matching checks" : "No checks"}
          description={filtered ? "Try other filters." : undefined}
        />
      )}

      {!error && data && data.total > 0 && (
        <ListBody loading={loading}>
          <Table stack>
            <TableHeader>
              <TableRow>
                <TableHead>User ID</TableHead>
                <TableHead>Score</TableHead>
                <TableHead>Unusual</TableHead>
                <TableHead>Outcome</TableHead>
                <TableHead>IP address</TableHead>
                <TableHead>Time</TableHead>
                <TableHead className="w-10 px-0">
                  <span className="sr-only">Details</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.entries.map((entry) => (
                <TableRow key={entry.id} onOpen={() => setSelected(entry)}>
                  <TableCell className="max-w-56">
                    <span className="flex items-center gap-2">
                      <RowButton
                        className="font-mono text-[0.8125rem]"
                        title={entry.userId}
                      >
                        {entry.userId}
                      </RowButton>
                      {entry.outcome === "account_takeover" && (
                        <span className="sm:hidden">
                          <Outcome outcome={entry.outcome} />
                        </span>
                      )}
                    </span>
                  </TableCell>
                  <TableCell className="whitespace-nowrap max-sm:text-right">
                    <Score entry={entry} />
                  </TableCell>
                  <TableCell className="max-sm:text-[var(--color-text-secondary)]">
                    <span className="max-sm:hidden">{unusual(entry)}</span>
                    {/* One line for both on a phone: what stands out first. */}
                    <span className="sm:hidden">
                      {entry.signals.length > 0 || !entry.outcome
                        ? unusual(entry)
                        : OUTCOMES[entry.outcome]}
                    </span>
                  </TableCell>
                  <TableCell className="whitespace-nowrap max-sm:hidden">
                    <Outcome outcome={entry.outcome} />
                  </TableCell>
                  <TableCell className="font-mono text-[0.8125rem] text-[var(--color-text-secondary)] max-sm:hidden">
                    {entry.ipAddress}
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-[var(--color-text-secondary)]">
                    {formatDateTime(entry.createdAt)}
                  </TableCell>
                  <TableCell className="px-0 max-sm:hidden">
                    <ChevronRight
                      className="h-4 w-4 text-[var(--color-text-secondary)]"
                      aria-hidden="true"
                    />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <Pager
            page={data.page}
            pageSize={PAGE_SIZE}
            shown={data.entries.length}
            total={data.total}
            totalPages={data.totalPages}
            noun={["check", "checks"]}
            loading={loading}
            onPage={setPage}
          />
        </ListBody>
      )}

      <SidePanel
        open={selected !== null}
        onOpenChange={(open) => !open && setSelected(null)}
        title={selected?.userId ?? ""}
        description={selected && formatExact(selected.createdAt)}
        footer={
          selected && (
            <>
              <Button
                variant="danger"
                onClick={() =>
                  setPending({ action: "delete", entry: selected })
                }
              >
                Delete this user&apos;s data
              </Button>
              {selected.outcome !== "account_takeover" && (
                <Button
                  variant="secondary"
                  onClick={() =>
                    setPending({ action: "takeover", entry: selected })
                  }
                >
                  This wasn&apos;t the user
                </Button>
              )}
            </>
          )
        }
      >
        {selected && (
          <dl>
            <Detail label="Score">
              <Score entry={selected} />
            </Detail>
            <Detail label="Unusual">{unusual(selected)}</Detail>
            <Detail label="Outcome">
              <Outcome outcome={selected.outcome} />
            </Detail>
            <Detail label="IP address" mono>
              {selected.ipAddress}
            </Detail>
            <Detail label="User ID" mono>
              {selected.userId}
            </Detail>
          </dl>
        )}
      </SidePanel>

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
        <div className="flex justify-end gap-2">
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
    </section>
  );
}
