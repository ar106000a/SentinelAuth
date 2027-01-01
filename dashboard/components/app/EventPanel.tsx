"use client";

import { SidePanel, Detail } from "@/components/ui/SidePanel";
import { riskTier } from "@/lib/risk";
import type { AuditLogEntry } from "@/lib/api";
import { formatEventType, formatReason } from "@/lib/audit-log-format";
import { formatExact } from "@/lib/format-time";

/** What the model got, with a friendly label, in this order. */
const MODEL_LABELS: [string, string][] = [
  ["is_new_device", "New device"],
  ["hour_frequency_score", "Hour familiarity (1 = usual)"],
  ["recent_failed_attempts", "Failed passwords in the last hour"],
  ["days_since_last_login", "Days since last sign-in"],
  ["geo_velocity_kmh", "Travel speed (km/h)"],
  ["velocity_anomaly", "Many IPs on the account"],
  ["login_hour", "Hour (UTC)"],
];
const DETAIL_LABELS: [string, string][] = [
  ["auth_method", "Signed in with"],
  ["provider", "Provider"],
  ["reason", "Reason"],
  ["mfa_reason", "MFA reason"],
  ["completed_via", "Completed via"],
  ["removed_unverified_password", "Removed unverified password"],
  ["password_replaced", "Replaced an unconfirmed password"],
  ["score_source", "Score source"],
  ["model_version", "Model"],
  ["sdk_version", "SDK version"],
];
const SHOWN = new Set([
  ...[...MODEL_LABELS, ...DETAIL_LABELS].map(([key]) => key),
  // Beside the score.
  "risk_threshold",
  "ip_address",
  "user_agent",
  "fingerprint",
  "geo_lat",
  "geo_lng",
  // Links a code to its sign-in; means nothing to a reader.
  "challenge_id",
]);

function formatValue(key: string, value: unknown): string {
  if (value === null || value === undefined) {
    return key === "days_since_last_login" ? "First sign-in" : "—";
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

const text = (value: unknown) => (typeof value === "string" ? value : null);

export function EventPanel({
  entry,
  onClose,
}: {
  entry: AuditLogEntry | null;
  onClose: () => void;
}) {
  return (
    <SidePanel
      open={entry !== null}
      onOpenChange={(open) => !open && onClose()}
      title={entry ? formatEventType(entry.eventType) : ""}
      description={
        entry &&
        `${entry.userEmail ? `${entry.userEmail}, ` : ""}${formatExact(entry.createdAt)}`
      }
    >
      {entry && <EventDetails entry={entry} />}
    </SidePanel>
  );
}

function EventDetails({ entry }: { entry: AuditLogEntry }) {
  const f = entry.features ?? {};
  const rows = (labels: [string, string][]) =>
    labels
      .filter(([key]) => key in f)
      .map(([key, label]) => [label, formatValue(key, f[key])]);
  const model = rows(MODEL_LABELS);
  const details = [
    ...(entry.mfaTriggered ? [["MFA involved", "Yes"]] : []),
    ...rows(DETAIL_LABELS),
    ...Object.keys(f)
      .filter((key) => !SHOWN.has(key))
      .map((key) => [
        // Keys come as snake_case or camelCase.
        formatEventType(key.replace(/([a-z])([A-Z])/g, "$1_$2").toLowerCase()),
        formatValue(key, f[key]),
      ]),
  ];
  const userAgent = entry.userAgent ?? text(f.user_agent);
  const fingerprint = entry.fingerprint ?? text(f.fingerprint);

  return (
    <>
      {entry.riskScore !== null && (
        <Score
          score={entry.riskScore}
          threshold={
            typeof f.risk_threshold === "number" ? f.risk_threshold : null
          }
          fallback={f.score_source === "fallback"}
        />
      )}
      {model.length > 0 && (
        <section>
          <h3 className="text-heading mb-1">What the model saw</h3>
          <dl>
            {model.map(([label, value]) => (
              <div key={label} className="flex justify-between gap-4 py-1">
                <dt className="text-body text-[var(--color-text-secondary)]">
                  {label}
                </dt>
                <dd className="text-body tabular-nums">{value}</dd>
              </div>
            ))}
          </dl>
        </section>
      )}
      {details.length > 0 && (
        <section>
          <h3 className="text-heading mb-1">Details</h3>
          <dl>
            {details.map(([label, value]) => (
              <Detail key={label} label={label}>
                {value}
              </Detail>
            ))}
          </dl>
        </section>
      )}
      {model.length === 0 && details.length === 0 && (
        <p className="text-body text-[var(--color-text-secondary)]">
          No risk details recorded for this event.
        </p>
      )}
      <section>
        <h3 className="text-heading mb-1">Where it came from</h3>
        <dl>
          <Detail label="IP address" mono>
            {entry.ipAddress ?? "—"}
          </Detail>
          {userAgent && (
            <Detail label="User agent" mono>
              {userAgent}
            </Detail>
          )}
          {fingerprint && (
            <Detail label="Device" mono>
              {fingerprint}
            </Detail>
          )}
        </dl>
      </section>
    </>
  );
}

/** The score on the scale it was judged on, with the threshold marked. */
function Score({
  score,
  threshold,
  fallback,
}: {
  score: number;
  threshold: number | null;
  fallback: boolean;
}) {
  return (
    <section>
      <p className="flex flex-wrap items-baseline gap-x-3">
        <span className="font-display text-[2rem] font-semibold leading-9 tracking-[-0.02em] tabular-nums">
          {score.toFixed(2)}
        </span>
        <span className="text-caption">
          {riskTier(score)} risk
          {threshold !== null &&
            `, ${score >= threshold ? "at or above" : "below"} your ${threshold.toFixed(2)} threshold`}
        </span>
      </p>
      <div aria-hidden="true" className="relative my-3 h-1.5">
        <div className="gradient-signal h-full rounded-full" />
        {threshold !== null && (
          <span
            className="absolute -inset-y-1 w-0.5 -translate-x-1/2 bg-[var(--color-text-secondary)]"
            style={{ left: `${threshold * 100}%` }}
          />
        )}
        <span
          className="absolute top-1/2 h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-[3px] border-[var(--color-surface)] bg-[var(--color-text-primary)] shadow-[0_0_0_1px_var(--color-border-strong)]"
          style={{ left: `clamp(0.5rem, ${score * 100}%, 100% - 0.5rem)` }}
        />
      </div>
      {fallback && (
        <p className="text-caption">
          The risk engine was unreachable. This is the fail-open or fail-closed
          default, not a score from the model.
        </p>
      )}
    </section>
  );
}
