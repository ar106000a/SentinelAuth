"use client";

import { Fragment, useState, useEffect, useCallback } from "react";
import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  ScrollText,
  X,
} from "lucide-react";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { Skeleton } from "@/components/ui/Skeleton";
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
  fetchAuditLogs,
  fetchAuditEventTypes,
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
import { cn } from "@/lib/cn";

const PAGE_SIZE = 20;

export const filterInputClass =
  "h-10 w-full min-w-0 rounded-[var(--radius-sm)] border border-[var(--color-border-strong)] bg-[var(--color-field)] px-3 text-sm text-[var(--color-text-primary)] outline-none transition-colors focus-visible:border-[var(--color-focus)] focus-visible:ring-2 focus-visible:ring-[var(--color-focus)] focus-visible:ring-offset-0";

interface Filters {
  /** A single type, "group:<label>", "scored", or "" for all. */
  event: string;
  fromDate: string;
  toDate: string;
  user: string;
  ip: string;
  minRisk: string;
  mfa: "" | "true" | "false";
}

const EMPTY_FILTERS: Filters = {
  event: "",
  fromDate: "",
  toDate: "",
  user: "",
  ip: "",
  minRisk: "",
  mfa: "",
};

function eventTypesFor(event: string): string[] | undefined {
  if (!event) return undefined;
  if (event === "scored") return SCORED_EVENT_TYPES;
  if (event.startsWith("group:")) {
    return EVENT_GROUPS.find((g) => g.label === event.slice(6))?.types;
  }
  return [event];
}

function formatDateTime(value: string): string {
  return new Date(value).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

/** Debounce text filters so typing doesn't fire a request per keystroke. */
export function useDebounced<T>(value: T, ms: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return debounced;
}

export function AuditLogTable() {
  const [filters, setFilters] = useState<Filters>(EMPTY_FILTERS);
  const [page, setPage] = useState(1);
  const [data, setData] = useState<AuditLogPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [counts, setCounts] = useState<Map<string, number>>(new Map());
  const [expanded, setExpanded] = useState<string | null>(null);

  const user = useDebounced(filters.user, 300);
  const ip = useDebounced(filters.ip, 300);
  const effective = { ...filters, user, ip };
  const key = JSON.stringify(effective);

  const set = <K extends keyof Filters>(k: K, v: Filters[K]) => {
    setFilters((f) => ({ ...f, [k]: v }));
    setPage(1);
  };

  const load = useCallback(async (f: Filters, pageValue: number) => {
    setLoading(true);
    setError(null);
    try {
      const result = await fetchAuditLogs({
        eventTypes: eventTypesFor(f.event),
        fromDate: f.fromDate || undefined,
        toDate: f.toDate || undefined,
        user: f.user.trim() || undefined,
        ip: f.ip.trim() || undefined,
        minRisk: f.minRisk ? Number(f.minRisk) : undefined,
        mfa: f.mfa ? f.mfa === "true" : undefined,
        page: pageValue,
        limit: PAGE_SIZE,
      });
      setData(result);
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
    setExpanded(null);
    load(effective, page);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, page]);

  const listedTypes = new Set(EVENT_GROUPS.flatMap((g) => g.types));
  const otherTypes = [...counts.keys()].filter((t) => !listedTypes.has(t));
  const label = (type: string) => {
    const n = counts.get(type);
    return n ? `${formatEventType(type)} (${n})` : formatEventType(type);
  };
  const active = JSON.stringify(filters) !== JSON.stringify(EMPTY_FILTERS);

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 items-end gap-3 md:grid-cols-3 xl:grid-cols-4">
        <select
          value={filters.event}
          onChange={(e) => set("event", e.target.value)}
          aria-label="Event type"
          className={cn(filterInputClass, "col-span-2 md:col-span-1")}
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
        </select>
        <input
          type="search"
          value={filters.user}
          onChange={(e) => set("user", e.target.value)}
          placeholder="User email"
          aria-label="Filter by user email"
          className={filterInputClass}
        />
        <input
          type="search"
          value={filters.ip}
          onChange={(e) => set("ip", e.target.value)}
          placeholder="IP starts with"
          aria-label="Filter by IP address prefix"
          className={filterInputClass}
        />
        <select
          value={filters.minRisk}
          onChange={(e) => set("minRisk", e.target.value)}
          aria-label="Minimum risk score"
          className={filterInputClass}
        >
          <option value="">Any risk</option>
          <option value="0.3">Risk ≥ 0.3</option>
          <option value="0.5">Risk ≥ 0.5</option>
          <option value="0.7">Risk ≥ 0.7</option>
          <option value="0.9">Risk ≥ 0.9</option>
        </select>
        <select
          value={filters.mfa}
          onChange={(e) => set("mfa", e.target.value as Filters["mfa"])}
          aria-label="MFA involved"
          className={filterInputClass}
        >
          <option value="">MFA: any</option>
          <option value="true">MFA involved</option>
          <option value="false">No MFA</option>
        </select>
        <label className="text-caption flex flex-col gap-1 md:flex-row md:items-center md:gap-2">
          <span className="shrink-0">From</span>
          <input
            type="date"
            value={filters.fromDate}
            max={filters.toDate || undefined}
            onChange={(e) => set("fromDate", e.target.value)}
            className={filterInputClass}
          />
        </label>
        <label className="text-caption flex flex-col gap-1 md:flex-row md:items-center md:gap-2">
          <span className="shrink-0">To</span>
          <input
            type="date"
            value={filters.toDate}
            min={filters.fromDate || undefined}
            onChange={(e) => set("toDate", e.target.value)}
            className={filterInputClass}
          />
        </label>
        {active && (
          <Button
            variant="ghost"
            className="h-10 justify-self-start"
            onClick={() => {
              setFilters(EMPTY_FILTERS);
              setPage(1);
            }}
          >
            <X className="h-4 w-4" /> Clear filters
          </Button>
        )}
      </div>

      {loading && !data && (
        <Card className="space-y-3 p-5">
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} className="h-10 w-full" />
          ))}
        </Card>
      )}

      {!loading && error && (
        <Card>
          <EmptyState
            icon={<AlertTriangle />}
            title="Couldn't load the audit log"
            description={error}
            action={
              <Button
                variant="secondary"
                size="sm"
                onClick={() => load(effective, page)}
              >
                Try again
              </Button>
            }
          />
        </Card>
      )}

      {!error && data && data.entries.length === 0 && (
        <Card>
          <EmptyState
            icon={<ScrollText />}
            title={active ? "No matching events" : "No events yet"}
            description={
              active
                ? "Try widening your filters."
                : "Events show up here once people sign in to your app."
            }
          />
        </Card>
      )}

      {!error && data && data.entries.length > 0 && (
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
                <TableHead className="w-8" />
                <TableHead>Event</TableHead>
                <TableHead>Risk</TableHead>
                <TableHead>MFA</TableHead>
                <TableHead>User</TableHead>
                <TableHead>IP</TableHead>
                <TableHead>Time</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.entries.map((entry) => {
                const open = expanded === entry.id;
                return (
                  <Fragment key={entry.id}>
                    <TableRow
                      clickable
                      onClick={() => setExpanded(open ? null : entry.id)}
                    >
                      <TableCell className="text-[var(--color-text-tertiary)]">
                        {/* The keyboard way in; the row's click handles both. */}
                        <button
                          type="button"
                          aria-expanded={open}
                          aria-label="Event details"
                          className="flex p-1"
                        >
                          {open ? (
                            <ChevronDown className="h-4 w-4" />
                          ) : (
                            <ChevronRight className="h-4 w-4" />
                          )}
                        </button>
                      </TableCell>
                      <TableCell className="whitespace-nowrap">
                        <span
                          className={
                            THREAT_EVENT_TYPES.has(entry.eventType)
                              ? "text-[var(--color-danger)]"
                              : undefined
                          }
                        >
                          {formatEventType(entry.eventType)}
                        </span>
                        {entry.eventType === "login_failed" &&
                          typeof entry.features?.reason === "string" && (
                            <span className="text-caption ml-2">
                              {formatReason(entry.features.reason)}
                            </span>
                          )}
                      </TableCell>
                      <TableCell>
                        {entry.riskScore !== null ? (
                          <span className="inline-flex items-center gap-2">
                            <RiskBadge score={entry.riskScore} />
                            {entry.features?.score_source === "fallback" && (
                              <span
                                className="text-caption"
                                title="The AI engine was unreachable; this is the fail-open/closed default, not a model score."
                              >
                                fallback
                              </span>
                            )}
                          </span>
                        ) : (
                          <span className="text-caption">—</span>
                        )}
                      </TableCell>
                      <TableCell>{entry.mfaTriggered ? "Yes" : "No"}</TableCell>
                      <TableCell>
                        {entry.userEmail ?? (
                          <span className="text-caption">—</span>
                        )}
                      </TableCell>
                      <TableCell className="text-data text-xs">
                        {entry.ipAddress ?? "—"}
                      </TableCell>
                      <TableCell className="text-data whitespace-nowrap text-xs">
                        {formatDateTime(entry.createdAt)}
                      </TableCell>
                    </TableRow>
                    {open && (
                      <TableRow className="hover:bg-transparent">
                        <TableCell colSpan={7} className="sm:pl-14">
                          <EntryDetails entry={entry} />
                        </TableCell>
                      </TableRow>
                    )}
                  </Fragment>
                );
              })}
            </TableBody>
          </Table>

          <div className="flex items-center justify-between">
            <p className="text-caption">
              {data.totalPages > 1
                ? `Page ${data.page} of ${data.totalPages} · `
                : ""}
              {data.total} event{data.total === 1 ? "" : "s"}
            </p>
            {data.totalPages > 1 && (
              <div className="flex gap-2">
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => p - 1)}
                >
                  Previous
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={page >= data.totalPages}
                  onClick={() => setPage((p) => p + 1)}
                >
                  Next
                </Button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/** Feature-vector keys shown with a friendly label, in this order. */
const FEATURE_LABELS: [string, string][] = [
  ["auth_method", "Signed in with"],
  ["provider", "Provider"],
  ["removed_unverified_password", "Removed unverified password"],
  ["password_replaced", "Replaced an unconfirmed password"],
  ["mfa_reason", "MFA reason"],
  ["risk_threshold", "Threshold at the time"],
  ["is_new_device", "New device"],
  ["hour_frequency_score", "Hour familiarity (1 = usual)"],
  ["recent_failed_attempts", "Failed passwords in the last hour"],
  ["days_since_last_login", "Days since last sign-in"],
  ["geo_velocity_kmh", "Travel speed (km/h)"],
  ["velocity_anomaly", "Many IPs on the account"],
  ["login_hour", "Hour (UTC)"],
  ["score_source", "Score source"],
  ["model_version", "Model"],
  ["completed_via", "Completed via"],
  ["reason", "Reason"],
  ["sdk_version", "SDK version"],
];

function formatValue(key: string, value: unknown): string {
  if (value === null || value === undefined) {
    return key === "days_since_last_login" ? "first sign-in" : "—";
  }
  if (key === "auth_method" || key === "provider") {
    return value === "google" ? "Google" : String(value);
  }
  if (
    key === "is_new_device" ||
    key === "velocity_anomaly" ||
    key === "removed_unverified_password"
  ) {
    return value === 1 || value === true ? "Yes" : "No";
  }
  if (key === "mfa_reason" || key === "reason")
    return formatReason(String(value));
  if (typeof value === "number") {
    return Number.isInteger(value) ? String(value) : value.toFixed(2);
  }
  if (typeof value === "object" && value !== null) {
    // Settings changes are logged as { from, to }.
    if ("from" in value && "to" in value) {
      const text = (v: unknown) =>
        typeof v === "string" ? v : JSON.stringify(v);
      return `${text(value.from)} \u2192 ${text(value.to)}`;
    }
    return JSON.stringify(value);
  }
  return String(value);
}

function EntryDetails({ entry }: { entry: AuditLogEntry }) {
  const f = entry.features ?? {};
  const known = FEATURE_LABELS.filter(([k]) => k in f);
  const shown = new Set([
    ...FEATURE_LABELS.map(([k]) => k),
    "ip_address",
    "user_agent",
    "fingerprint",
    "geo_lat",
    "geo_lng",
    // Links a code to its sign-in; means nothing to a reader.
    "challenge_id",
  ]);
  const extra = Object.keys(f).filter((k) => !shown.has(k));
  const rows: [string, string][] = [
    ...known.map(([k, l]) => [l, formatValue(k, f[k])] as [string, string]),
    ...extra.map(
      // Keys come as snake_case or camelCase.
      (k) =>
        [
          formatEventType(k.replace(/([a-z])([A-Z])/g, "$1_$2").toLowerCase()),
          formatValue(k, f[k]),
        ] as [string, string]
    ),
  ];
  const userAgent =
    entry.userAgent ?? (typeof f.user_agent === "string" ? f.user_agent : null);
  const fingerprint =
    entry.fingerprint ??
    (typeof f.fingerprint === "string" ? f.fingerprint : null);

  return (
    <div className="sticky left-4 max-w-[calc(100vw-4rem)] space-y-3 py-2 sm:max-w-none">
      {rows.length > 0 ? (
        <dl className="grid grid-cols-1 gap-x-8 gap-y-1.5 sm:grid-cols-2 lg:grid-cols-3">
          {rows.map(([label, value]) => (
            <div key={label} className="flex justify-between gap-4 text-sm">
              <dt className="text-caption">{label}</dt>
              <dd className="text-data text-xs">{value}</dd>
            </div>
          ))}
        </dl>
      ) : (
        <p className="text-caption">No risk details recorded for this event.</p>
      )}
      {(userAgent || fingerprint) && (
        <div className="space-y-1 text-xs">
          {userAgent && (
            <p className="text-caption break-all">
              <span className="text-[var(--color-text-secondary)]">
                User agent:{" "}
              </span>
              {userAgent}
            </p>
          )}
          {fingerprint && (
            <p className="text-caption break-all">
              <span className="text-[var(--color-text-secondary)]">
                Device:{" "}
              </span>
              {fingerprint}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
