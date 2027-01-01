"use client";

import { useState, useEffect, useCallback } from "react";
import {
  ChevronRight,
  Download,
  ScrollText,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Badge, RiskScore } from "@/components/ui/Badge";
import { Input } from "@/components/ui/Input";
import { Pager } from "@/components/ui/Pager";
import { SearchInput } from "@/components/ui/SearchInput";
import { Select } from "@/components/ui/Select";
import {
  RowButton,
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
} from "@/components/ui/Table";
import { EventPanel } from "@/components/app/EventPanel";
import {
  ListBody,
  ListEmpty,
  ListError,
  ListSkeleton,
} from "@/components/app/ListStates";
import {
  fetchAuditLogs,
  fetchAuditEventTypes,
  exportAuditLogs,
  errorText,
  MAX_EXPORTED_EVENTS,
  ApiError,
  type AuditLogEntry,
  type AuditLogPage,
} from "@/lib/api";
import {
  EVENT_GROUPS,
  SCORED_EVENT_TYPES,
  THREAT_EVENT_TYPES,
  formatEventType,
  formatReason,
} from "@/lib/audit-log-format";
import { EMPTY_FILTERS, type AuditFilters } from "@/lib/audit-log-filters";
import { formatDateTime } from "@/lib/format-time";
import { useToast } from "@/lib/toast";
import { useDebounced } from "@/lib/use-debounced";

const PAGE_SIZE = 20;
const RISKS = ["0.3", "0.5", "0.7", "0.9"];
/** Two in a row on a phone, and in line from there on. */
const control = "max-sm:flex-1 max-sm:basis-[calc(50%-0.25rem)]";

function eventTypesFor(event: string): string[] | undefined {
  if (!event) return undefined;
  if (event === "scored") return SCORED_EVENT_TYPES;
  if (event.startsWith("group:")) {
    return EVENT_GROUPS.find((g) => g.label === event.slice(6))?.types;
  }
  return [event];
}

/** "YYYY-MM-DD" of the first of the last N days, today included. */
function firstDay(days: string): string {
  const date = new Date();
  date.setDate(date.getDate() - Number(days) + 1);
  const two = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
}

const query = (f: AuditFilters) => ({
  eventTypes: eventTypesFor(f.event),
  fromDate:
    f.time === "custom"
      ? f.fromDate || undefined
      : f.time
        ? firstDay(f.time)
        : undefined,
  toDate: (f.time === "custom" && f.toDate) || undefined,
  user: f.user.trim() || undefined,
  ip: f.ip.trim() || undefined,
  minRisk: f.minRisk ? Number(f.minRisk) : undefined,
  mfa: f.mfa ? f.mfa === "true" : undefined,
});

const fetchPage = (f: AuditFilters, page: number) =>
  fetchAuditLogs({ ...query(f), page, limit: PAGE_SIZE });

/** What an event's name alone doesn't say. */
function EventNote({ entry }: { entry: AuditLogEntry }) {
  const reason = entry.features?.reason;
  if (entry.eventType === "login_failed" && typeof reason === "string") {
    return (
      <Badge className="min-w-0 max-w-64 shrink">
        <span className="truncate">{formatReason(reason)}</span>
      </Badge>
    );
  }
  if (THREAT_EVENT_TYPES.has(entry.eventType)) {
    return <Badge variant="danger">Threat</Badge>;
  }
  if (entry.eventType === "login_success" && entry.mfaTriggered) {
    return <Badge>With MFA</Badge>;
  }
  return null;
}

export function AuditLogTable({ initial }: { initial: AuditFilters }) {
  const [filters, setFilters] = useState(initial);
  const [moreOpen, setMoreOpen] = useState(false);
  const [page, setPage] = useState(1);
  const [data, setData] = useState<AuditLogPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [counts, setCounts] = useState<Map<string, number>>(new Map());
  const [selected, setSelected] = useState<AuditLogEntry | null>(null);
  const [exporting, setExporting] = useState(false);
  const { toast } = useToast();

  const user = useDebounced(filters.user, 300);
  const ip = useDebounced(filters.ip, 300);
  const effective = { ...filters, user, ip };
  const key = JSON.stringify(effective);

  const set = <K extends keyof AuditFilters>(k: K, v: AuditFilters[K]) => {
    setFilters((f) => ({ ...f, [k]: v }));
    setPage(1);
  };

  const load = useCallback(async (f: AuditFilters, pageValue: number) => {
    setLoading(true);
    setError(null);
    try {
      setData(await fetchPage(f, pageValue));
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "Couldn't load the audit log. Check your connection and try again."
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchAuditEventTypes()
      .then((res) =>
        setCounts(new Map(res.types.map((t) => [t.eventType, t.count])))
      )
      .catch(() => {});
  }, []);

  useEffect(() => {
    void load(effective, page);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, page]);

  const listedTypes = new Set(EVENT_GROUPS.flatMap((g) => g.types));
  const otherTypes = [...counts.keys()].filter((t) => !listedTypes.has(t));
  const label = (type: string) => {
    const n = counts.get(type);
    return n ? `${formatEventType(type)} (${n})` : formatEventType(type);
  };
  const active = JSON.stringify(filters) !== JSON.stringify(EMPTY_FILTERS);
  const more = [filters.ip, filters.mfa].filter(Boolean).length;
  const exportCsv = async () => {
    setExporting(true);
    try {
      const url = URL.createObjectURL(await exportAuditLogs(query(filters)));
      const link = document.createElement("a");
      link.href = url;
      link.download = `audit-log-${firstDay("1")}.csv`;
      link.click();
      URL.revokeObjectURL(url);
      if (data && data.total > MAX_EXPORTED_EVENTS) {
        toast({
          variant: "default",
          title: `Exported the newest ${MAX_EXPORTED_EVENTS.toLocaleString("en-US")} events`,
          description: "For older ones, choose dates and export again.",
        });
      }
    } catch (err) {
      toast({
        variant: "danger",
        title: "Couldn't export the log",
        description: errorText(err),
      });
    } finally {
      setExporting(false);
    }
  };
  const clear = () => {
    setFilters(EMPTY_FILTERS);
    setPage(1);
  };
  // The overview links here with the app's own threshold.
  const risks =
    filters.minRisk && !RISKS.includes(filters.minRisk)
      ? [...RISKS, filters.minRisk].sort()
      : RISKS;

  return (
    <div className="space-y-3">
      <div className="space-y-2">
        <div className="flex flex-wrap gap-2">
          <SearchInput
            value={filters.user}
            onChange={(e) => set("user", e.target.value)}
            placeholder="User email"
            aria-label="Filter by user email"
            className="basis-full sm:max-w-80 sm:flex-1 sm:basis-60"
          />
          <Select
            value={filters.event}
            onChange={(e) => set("event", e.target.value)}
            aria-label="Event type"
            className={`${control} sm:w-44`}
          >
            <option value="">All events</option>
            <option value="scored">Scored sign-ins only</option>
            {EVENT_GROUPS.map((group) => (
              <optgroup key={group.label} label={group.label}>
                <option value={`group:${group.label}`}>{group.all}</option>
                {group.types.map((type) => (
                  <option key={type} value={type}>
                    {label(type)}
                  </option>
                ))}
              </optgroup>
            ))}
            {otherTypes.length > 0 && (
              <optgroup label="Other">
                {otherTypes.map((type) => (
                  <option key={type} value={type}>
                    {label(type)}
                  </option>
                ))}
              </optgroup>
            )}
          </Select>
          <Select
            value={filters.minRisk}
            onChange={(e) => set("minRisk", e.target.value)}
            aria-label="Minimum risk score"
            className={`${control} sm:w-32`}
          >
            <option value="">Any risk</option>
            {risks.map((risk) => (
              <option key={risk} value={risk}>
                Risk ≥ {risk}
              </option>
            ))}
          </Select>
          <Select
            value={filters.time}
            onChange={(e) =>
              set("time", e.target.value as AuditFilters["time"])
            }
            aria-label="Time"
            className={`${control} sm:w-36`}
          >
            <option value="">Any time</option>
            <option value="1">Today</option>
            <option value="7">Last 7 days</option>
            <option value="30">Last 30 days</option>
            <option value="90">Last 90 days</option>
            <option value="custom">Choose dates</option>
          </Select>
          <Button
            variant="secondary"
            aria-expanded={moreOpen}
            aria-controls="more-filters"
            onClick={() => setMoreOpen((open) => !open)}
            className={`${control} px-3`}
          >
            <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
            More filters{more > 0 && ` (${more})`}
          </Button>
          <Button
            variant="secondary"
            onClick={() => void exportCsv()}
            disabled={exporting || !data?.total}
            className={`${control} px-3`}
          >
            <Download className="h-4 w-4" aria-hidden="true" />
            {exporting ? "Exporting…" : "Export CSV"}
          </Button>
          {active && (
            <Button variant="ghost" onClick={clear} className="px-3">
              <X className="h-4 w-4" aria-hidden="true" /> Clear filters
            </Button>
          )}
        </div>

        <div id="more-filters" className="flex flex-wrap gap-2 empty:hidden">
          {filters.time === "custom" && (
            <>
              <label className="text-caption flex items-center gap-2 max-sm:basis-full">
                <span className="w-9 shrink-0">From</span>
                <Input
                  type="date"
                  value={filters.fromDate}
                  max={filters.toDate || undefined}
                  onChange={(e) => set("fromDate", e.target.value)}
                />
              </label>
              <label className="text-caption flex items-center gap-2 max-sm:basis-full">
                <span className="w-9 shrink-0 sm:w-auto">To</span>
                <Input
                  type="date"
                  value={filters.toDate}
                  min={filters.fromDate || undefined}
                  onChange={(e) => set("toDate", e.target.value)}
                />
              </label>
            </>
          )}
          {moreOpen && (
            <>
              <div className={`${control} sm:w-44`}>
                <Input
                  type="search"
                  value={filters.ip}
                  onChange={(e) => set("ip", e.target.value)}
                  placeholder="IP starts with"
                  aria-label="Filter by IP address prefix"
                />
              </div>
              <Select
                value={filters.mfa}
                onChange={(e) =>
                  set("mfa", e.target.value as AuditFilters["mfa"])
                }
                aria-label="MFA involved"
                className={`${control} sm:w-36`}
              >
                <option value="">MFA: any</option>
                <option value="true">MFA involved</option>
                <option value="false">No MFA</option>
              </Select>
            </>
          )}
        </div>
      </div>

      {loading && !data && <ListSkeleton rows={12} />}

      {!loading && error && (
        <ListError
          title="Couldn't load the audit log"
          description={error}
          onRetry={() => void load(effective, page)}
        />
      )}

      {!error && data && data.entries.length === 0 && (
        <ListEmpty
          icon={<ScrollText />}
          title={active ? "No matching events" : "No events yet"}
          description={
            active
              ? "Try widening your filters."
              : "Events show up here once people sign in to your app."
          }
          action={
            active && (
              <Button variant="secondary" size="sm" onClick={clear}>
                Show all events
              </Button>
            )
          }
        />
      )}

      {!error && data && data.entries.length > 0 && (
        <ListBody loading={loading}>
          <Table stack>
            <TableHeader>
              <TableRow>
                <TableHead>Event</TableHead>
                <TableHead>Risk</TableHead>
                <TableHead>User</TableHead>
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
                  <TableCell className="sm:whitespace-nowrap">
                    <span className="flex items-center gap-x-2 gap-y-1 max-sm:flex-wrap">
                      <RowButton>{formatEventType(entry.eventType)}</RowButton>
                      <EventNote entry={entry} />
                    </span>
                  </TableCell>
                  <TableCell className="whitespace-nowrap max-sm:text-right">
                    {entry.riskScore !== null && (
                      <span className="inline-flex items-baseline gap-2">
                        <RiskScore score={entry.riskScore} />
                        {entry.features?.score_source === "fallback" && (
                          <span
                            className="text-caption"
                            title="The risk engine was unreachable; this is the fail-open/closed default, not a model score."
                          >
                            fallback
                          </span>
                        )}
                      </span>
                    )}
                  </TableCell>
                  <TableCell className="max-w-72 truncate max-sm:text-[var(--color-text-secondary)]">
                    {entry.userEmail}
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
            noun={["event", "events"]}
            loading={loading}
            onPage={setPage}
          />
        </ListBody>
      )}

      <EventPanel entry={selected} onClose={() => setSelected(null)} />
    </div>
  );
}
