"use client";

import { useCallback, useEffect, useState } from "react";
import { AlertTriangle } from "lucide-react";
import { Dialog } from "@/components/ui/Dialog";
import { Button } from "@/components/ui/Button";
import {
  SettingRow,
  SettingRowError,
  SettingRowSkeleton,
} from "@/components/ui/SettingRow";
import { EditableList } from "@/components/app/EditableList";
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

  const open = useCallback(() => {
    load()
      .then(() => setLoadError(false))
      .catch(() => setLoadError(true));
  }, [load]);
  useEffect(open, [open]);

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

  if (loadError) return <SettingRowError title="Mobile apps" onRetry={open} />;
  if (!apps) return <SettingRowSkeleton />;

  const add = async (id: string) => {
    if (apps.some((app) => app.toLowerCase() === id.toLowerCase())) {
      setError("This app is already in the list.");
      return false;
    }
    return save([...apps, id], "App added");
  };

  return (
    <SettingRow
      title="Mobile apps"
      description={
        <>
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
        </>
      }
    >
      <EditableList
        inputLabel="Bundle ID or package name"
        listLabel="Your mobile apps"
        placeholder="com.yourcompany.app"
        items={apps}
        error={error}
        disabled={busy}
        onAdd={add}
        onRemove={setRemoving}
      >
        {botCheckOn && apps.length > 0 && (
          <div role="alert" className="flex gap-2.5">
            <AlertTriangle
              className="mt-0.5 h-4 w-4 shrink-0 text-[var(--color-warning)]"
              aria-hidden="true"
            />
            <p className="text-caption text-[var(--color-text-primary)]">
              The bot check is on, and it needs a web page. People can sign in
              in your apps, but they can&apos;t create an account there until
              you turn it off.
            </p>
          </div>
        )}
      </EditableList>

      <Dialog
        open={removing !== null}
        onOpenChange={(open) => {
          if (!open) setRemoving(null);
        }}
        title="Remove this app?"
        description={`${removing ?? "The app"} stops working with SentinelAuth: nobody can sign in there, and people who are signed in are signed out the next time they use it.`}
      >
        <div className="flex justify-end gap-2">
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
    </SettingRow>
  );
}
