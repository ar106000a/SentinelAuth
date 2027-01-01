"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Badge, RiskScore } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Detail, SidePanel } from "@/components/ui/SidePanel";
import { Skeleton } from "@/components/ui/Skeleton";
import { fetchAuditLogs, type AuditLogEntry, type TenantUser } from "@/lib/api";
import { formatEventType } from "@/lib/audit-log-format";
import { formatAgo, formatDateTime, formatDay } from "@/lib/format-time";

const SHOWN = 6;

export function UserPanel({
  user,
  error,
  onClose,
  onReset,
  onBlock,
  onDelete,
}: {
  user: TenantUser | null;
  /** Why an action couldn't start. */
  error: string | null;
  onClose: () => void;
  onReset: (user: TenantUser) => void;
  /** Blocks them, or lets them in again. */
  onBlock: (user: TenantUser) => void;
  onDelete: (user: TenantUser) => void;
}) {
  return (
    <SidePanel
      open={user !== null}
      onOpenChange={(open) => !open && onClose()}
      title={user?.email ?? ""}
      description={user && `Joined ${formatDay(user.createdAt)}`}
      footer={
        user && (
          <>
            {error && (
              <p
                role="alert"
                className="text-caption basis-full text-[var(--color-danger)]"
              >
                {error}
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" onClick={() => onBlock(user)}>
                {user.blocked ? "Unblock" : "Block"}
              </Button>
              {(user.mfaEnabled || user.frozen) && (
                <Button variant="secondary" onClick={() => onReset(user)}>
                  {user.frozen ? "Unfreeze" : "Reset two-factor"}
                </Button>
              )}
            </div>
            <Button variant="danger" onClick={() => onDelete(user)}>
              Delete user
            </Button>
          </>
        )
      }
    >
      {user && (
        <>
          <dl>
            <Detail label="Status">
              <span className="flex flex-wrap gap-2">
                {user.isVerified ? (
                  <Badge variant="success">Email verified</Badge>
                ) : (
                  <Badge variant="warning">Unverified</Badge>
                )}
                {user.blocked && <Badge variant="danger">Blocked</Badge>}
                {user.frozen && <Badge variant="danger">Frozen</Badge>}
              </span>
            </Detail>
            <Detail label="Two-factor">{user.mfaEnabled ? "On" : "Off"}</Detail>
            <Detail label="Last sign-in">
              {user.lastLoginAt
                ? `${formatDateTime(user.lastLoginAt)} (${formatAgo(user.lastLoginAt)})`
                : "Never"}
            </Detail>
            <Detail label="Last IP address" mono>
              {user.lastLoginIp ?? "—"}
            </Detail>
            <Detail label="User ID" mono>
              {user.id}
            </Detail>
          </dl>
          {user.blocked && (
            <p className="text-caption">
              You blocked this user. They can&apos;t sign in until you unblock
              them.
            </p>
          )}
          {user.frozen && (
            <p className="text-caption">
              Someone with access to this mailbox reported a change that
              wasn&apos;t theirs. Nobody can sign in until you unfreeze the
              account.
            </p>
          )}
          <RecentEvents key={user.id} email={user.email} />
        </>
      )}
    </SidePanel>
  );
}

function RecentEvents({ email }: { email: string }) {
  const [events, setEvents] = useState<AuditLogEntry[] | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(() => {
    fetchAuditLogs({ user: email, limit: 50 })
      .then(({ entries }) => {
        setFailed(false);
        // The API looks for emails that contain this one: joann@ has ann@.
        setEvents(entries.filter((e) => e.userEmail === email));
      })
      .catch(() => setFailed(true));
  }, [email]);
  useEffect(load, [load]);

  return (
    <section>
      <h3 className="text-heading mb-1">Recent events</h3>
      {failed ? (
        <div className="flex items-center justify-between gap-3 py-1">
          <p className="text-body">Couldn&apos;t load the events.</p>
          <Button variant="secondary" size="sm" onClick={load}>
            Try again
          </Button>
        </div>
      ) : !events ? (
        <div className="space-y-3 py-2" role="status" aria-label="Loading">
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-full" />
        </div>
      ) : events.length === 0 ? (
        <p className="text-body text-[var(--color-text-secondary)]">
          Nothing recorded yet.
        </p>
      ) : (
        <>
          <ul>
            {events.slice(0, SHOWN).map((e) => (
              <li
                key={e.id}
                className="text-body flex items-center justify-between gap-3 border-t border-[var(--color-border)] py-2 first:border-t-0"
              >
                <span className="min-w-0">{formatEventType(e.eventType)}</span>
                <span className="flex shrink-0 items-center gap-3 tabular-nums text-[var(--color-text-secondary)]">
                  {e.riskScore !== null && <RiskScore score={e.riskScore} />}
                  {formatDateTime(e.createdAt)}
                </span>
              </li>
            ))}
          </ul>
          <Link
            href={`/app/audit-logs?user=${encodeURIComponent(email)}`}
            className="text-body mt-3 inline-block underline underline-offset-[3px]"
          >
            See all in audit logs
          </Link>
        </>
      )}
    </section>
  );
}
