"use client";

import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, Plus, Trash2 } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { Dialog } from "@/components/ui/Dialog";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Skeleton } from "@/components/ui/Skeleton";
import {
  fetchBotCheck,
  fetchTenantSettings,
  updateTenantSettings,
  ApiError,
} from "@/lib/api";
import { useToast } from "@/lib/toast";

/**
 * Settings → Mobile apps: the bundle ids and package names that may use the
 * publishable key without being a website.
 */
export function MobileAppsCard() {
  const { toast } = useToast();
  const [apps, setApps] = useState<string[] | null>(null);
  const [botCheckOn, setBotCheckOn] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [newApp, setNewApp] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [settings, botCheck] = await Promise.all([
      fetchTenantSettings(),
      fetchBotCheck(),
    ]);
    setApps(settings.mobileApps);
    setBotCheckOn(botCheck.enabled);
  }, []);

  useEffect(() => {
    load().catch(() => setLoadError(true));
  }, [load]);

  const save = async (mobileApps: string[], done: string) => {
    setBusy(true);
    setError(null);
    try {
      await updateTenantSettings({ mobileApps });
      await load();
      toast({ variant: "success", title: done });
      return true;
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Couldn't save. Try again."
      );
      return false;
    } finally {
      setBusy(false);
    }
  };

  if (loadError) {
    return (
      <Card className="p-6">
        <p className="text-caption">Couldn&apos;t load your mobile apps.</p>
      </Card>
    );
  }
  if (!apps) {
    return (
      <Card className="space-y-3 p-6">
        <Skeleton className="h-5 w-48" />
        <Skeleton className="h-4 w-80 max-w-full" />
      </Card>
    );
  }

  const add = async () => {
    const id = newApp.trim();
    if (!id) return;
    if (apps.some((app) => app.toLowerCase() === id.toLowerCase())) {
      setError("This app is already in the list.");
      return;
    }
    if (await save([...apps, id], "App added")) setNewApp("");
  };

  return (
    <Card className="space-y-4 p-6">
      <div>
        <p className="text-body font-medium text-[var(--color-text-primary)]">
          Mobile apps
        </p>
        <p className="text-caption mt-1 max-w-md">
          Apps that may sign people in with your publishable key. Add the bundle
          ID (iOS) and the package name (Android) from your{" "}
          <code>app.json</code>.{" "}
          <a
            href="https://github.com/ar106000a/SentinelAuth/tree/main/packages/expo#readme"
            target="_blank"
            rel="noreferrer"
            className="text-[var(--color-text-primary)] underline underline-offset-2"
          >
            Mobile quickstart
          </a>
        </p>
      </div>

      {botCheckOn && apps.length > 0 && (
        <div role="alert" className="flex gap-3">
          <AlertTriangle
            className="mt-0.5 h-5 w-5 shrink-0 text-[var(--color-warning)]"
            aria-hidden="true"
          />
          <p className="text-caption text-[var(--color-text-primary)]">
            The bot check is on, and it needs a web page. People can sign in in
            your apps, but they can&apos;t create an account there until you
            turn it off.
          </p>
        </div>
      )}

      <div className="flex items-end gap-2">
        <div className="min-w-0 flex-1">
          <Input
            label="Bundle ID or package name"
            placeholder="com.yourcompany.app"
            value={newApp}
            onChange={(e) => setNewApp(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== "Enter") return;
              e.preventDefault();
              void add();
            }}
            disabled={busy}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
          />
        </div>
        <Button
          type="button"
          variant="secondary"
          onClick={() => void add()}
          disabled={busy || !newApp.trim()}
        >
          <Plus className="h-4 w-4" />
          Add
        </Button>
      </div>

      {error && (
        <p role="alert" className="text-caption text-[var(--color-danger)]">
          {error}
        </p>
      )}

      {apps.length > 0 && (
        <ul className="space-y-2" aria-label="Your mobile apps">
          {apps.map((app) => (
            <li
              key={app}
              className="flex items-center justify-between gap-2 rounded-[var(--radius-md)] border border-[var(--color-border-subtle)] px-3 py-2"
            >
              <span className="min-w-0 break-all font-mono text-xs text-[var(--color-text-primary)]">
                {app}
              </span>
              <Button
                type="button"
                variant="ghost"
                onClick={() => setRemoving(app)}
                disabled={busy}
                aria-label={`Remove ${app}`}
              >
                <Trash2 className="h-4 w-4 text-[var(--color-text-secondary)]" />
              </Button>
            </li>
          ))}
        </ul>
      )}

      <Dialog
        open={removing !== null}
        onOpenChange={(open) => {
          if (!open) setRemoving(null);
        }}
        title="Remove this app?"
        description={`${removing ?? "The app"} stops working with SentinelAuth: nobody can sign in there, and people who are signed in are signed out the next time they use it.`}
      >
        <div className="flex justify-end gap-2 pt-2">
          <Button
            variant="ghost"
            onClick={() => setRemoving(null)}
            disabled={busy}
          >
            Cancel
          </Button>
          <Button
            variant="danger"
            disabled={busy}
            onClick={() =>
              void save(
                apps.filter((app) => app !== removing),
                "App removed"
              ).then(() => setRemoving(null))
            }
          >
            Remove app
          </Button>
        </div>
      </Dialog>
    </Card>
  );
}
