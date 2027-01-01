import { EVENT_GROUPS } from "@/lib/audit-log-format";

export interface AuditFilters {
  /** A single type, "group:<label>", "scored", or "" for all. */
  event: string;
  user: string;
  minRisk: string;
  /** The last N days, or the two dates below. */
  time: "" | "1" | "7" | "30" | "90" | "custom";
  fromDate: string;
  toDate: string;
  ip: string;
  mfa: "" | "true" | "false";
}

export const EMPTY_FILTERS: AuditFilters = {
  event: "",
  user: "",
  minRisk: "",
  time: "",
  fromDate: "",
  toDate: "",
  ip: "",
  mfa: "",
};

const DAYS = ["1", "7", "30", "90"] as const;
const EVENTS = new Set([
  "scored",
  ...EVENT_GROUPS.flatMap((g) => [`group:${g.label}`, ...g.types]),
]);

/**
 * The filters in a link such as /app/audit-logs?event=group:Threats&days=30.
 * Anything that isn't one of ours is left out.
 */
export function filtersFromLink(
  params: Record<string, string | string[] | undefined>
): AuditFilters {
  const get = (name: string) => {
    const value = params[name];
    return typeof value === "string" ? value : "";
  };
  const risk = get("minRisk");
  return {
    ...EMPTY_FILTERS,
    event: EVENTS.has(get("event")) ? get("event") : "",
    user: get("user").slice(0, 254),
    minRisk: /^(0(\.\d{1,6})?|1)$/.test(risk) ? risk : "",
    time: DAYS.find((d) => d === get("days")) ?? "",
  };
}
