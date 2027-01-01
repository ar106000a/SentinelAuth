"use client";

import { useCallback, useEffect, useState } from "react";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import {
  SettingRow,
  SettingRowError,
  SettingRowSkeleton,
} from "@/components/ui/SettingRow";
import {
  endOtherSessions,
  endSession,
  errorText,
  fetchSessions,
  type DashboardSession,
} from "@/lib/api";
import { formatDateTime } from "@/lib/format-time";
import { useToast } from "@/lib/toast";

/** Settings → where the customer is signed in to the dashboard. */
export function SessionsCard() {
  const { toast } = useToast();
  const [sessions, setSessions] = useState<DashboardSession[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setSessions(await fetchSessions());
      setLoadError(false);
    } catch {
      setLoadError(true);
    }
  }, []);
  useEffect(() => void load(), [load]);

  const end = async (action: () => Promise<unknown>, done: string) => {
    setBusy(true);
    setError(null);
    try {
      await action();
      toast({ variant: "success", title: done });
      await load();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const title = "Where you're signed in";
  if (loadError) {
    return <SettingRowError title={title} onRetry={() => void load()} />;
  }
  if (!sessions) return <SettingRowSkeleton />;

  return (
    <SettingRow
      title={title}
      description="A dashboard sign-in lasts 24 hours. End one you don't recognise, then change your password."
    >
      <ul className="divide-y divide-[var(--color-border)]">
        {sessions.map((session) => (
          <li
            key={session.id}
            className="flex items-center justify-between gap-4 py-3 first:pt-0"
          >
            <div className="min-w-0">
              <p className="text-body flex flex-wrap items-center gap-2">
                {session.device}
                {session.current && (
                  <Badge variant="success">This device</Badge>
                )}
              </p>
              <p className="text-caption">
                {session.ipAddress ?? "Unknown address"}, signed in{" "}
                {formatDateTime(session.createdAt)}
              </p>
            </div>
            {!session.current && (
              <Button
                variant="ghost"
                size="sm"
                disabled={busy}
                aria-label={`Sign out ${session.device}, signed in ${formatDateTime(session.createdAt)}`}
                onClick={() =>
                  void end(() => endSession(session.id), "Signed out there")
                }
              >
                Sign out
              </Button>
            )}
          </li>
        ))}
      </ul>
      {sessions.length > 1 && (
        <Button
          variant="secondary"
          className="mt-2"
          disabled={busy}
          onClick={() =>
            void end(endOtherSessions, "Your other devices were signed out")
          }
        >
          Sign out all other devices
        </Button>
      )}
      {error && (
        <p
          role="alert"
          className="text-caption mt-2 text-[var(--color-danger)]"
        >
          {error}
        </p>
      )}
    </SettingRow>
  );
}
