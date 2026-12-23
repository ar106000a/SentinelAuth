"use client";

import { useEffect, useState } from "react";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Switch } from "@/components/ui/Switch";
import { Input } from "@/components/ui/Input";
import { Skeleton } from "@/components/ui/Skeleton";
import {
  fetchBotCheck,
  updateBotCheck,
  ApiError,
  type BotCheckSettings,
  type BotCheckUpdate,
} from "@/lib/api";
import { useToast } from "@/lib/toast";

/**
 * Settings → Bot check: Cloudflare Turnstile on the app's sign-ups, with the
 * tenant's own keys. The secret key is write-only.
 */
export function BotCheckCard() {
  const { toast } = useToast();
  const [settings, setSettings] = useState<BotCheckSettings | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [siteKey, setSiteKey] = useState("");
  const [secretKey, setSecretKey] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    fetchBotCheck()
      .then((s) => {
        setSettings(s);
        setSiteKey(s.siteKey ?? "");
      })
      .catch(() => setLoadError(true));
  }, []);

  const save = async (update: BotCheckUpdate, done: string) => {
    setBusy(true);
    setError(null);
    try {
      const s = await updateBotCheck(update);
      setSettings(s);
      setSiteKey(s.siteKey ?? "");
      setSecretKey("");
      toast({ variant: "success", title: done });
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Couldn't save. Try again."
      );
    } finally {
      setBusy(false);
    }
  };

  if (loadError) {
    return (
      <Card className="p-6">
        <p className="text-caption">Couldn&apos;t load bot check settings.</p>
      </Card>
    );
  }
  if (!settings) {
    return (
      <Card className="space-y-3 p-6">
        <Skeleton className="h-5 w-48" />
        <Skeleton className="h-4 w-80 max-w-full" />
      </Card>
    );
  }

  const hasKeys = Boolean(settings.siteKey && settings.hasSecretKey);
  const keysChanged =
    siteKey.trim() !== (settings.siteKey ?? "") || secretKey.trim() !== "";

  return (
    <Card className="space-y-5 p-6">
      <div className="flex items-start justify-between gap-6">
        <div>
          <p className="text-body font-medium text-[var(--color-text-primary)]">
            Bot check on sign-ups
          </p>
          <p className="text-caption mt-1 max-w-md">
            Stops scripts from creating fake accounts in your app, using
            Cloudflare Turnstile. People rarely notice it: Cloudflare asks for a
            click only when it isn&apos;t sure.
          </p>
        </div>
        <Switch
          checked={settings.enabled}
          disabled={busy || (!settings.enabled && !hasKeys)}
          onCheckedChange={(enabled) =>
            void save(
              { enabled },
              enabled ? "Bot check turned on" : "Bot check turned off"
            )
          }
          label="Bot check on sign-ups"
        />
      </div>

      <p className="text-caption text-[var(--color-text-secondary)]">
        {settings.enabled
          ? "On. Create a test account in your app to make sure sign-ups work."
          : hasKeys
            ? "Before you turn it on, update your app to version 0.4.0 or later of @sentinelauth/react or @sentinelauth/sdk. With an older version, nobody could sign up."
            : "Add your Turnstile keys to turn this on. They are free."}
      </p>

      <div className="space-y-4 border-t border-[var(--color-border)] pt-5">
        <p className="text-body font-medium text-[var(--color-text-primary)]">
          Your Turnstile keys
        </p>
        <ol className="text-caption list-decimal space-y-1 pl-5 text-[var(--color-text-secondary)]">
          <li>
            In your{" "}
            <a
              href="https://dash.cloudflare.com/?to=/:account/turnstile"
              target="_blank"
              rel="noreferrer"
              className="text-[var(--color-text-primary)] underline underline-offset-2"
            >
              Cloudflare account
            </a>
            , open Turnstile and add a widget. A free account is enough.
          </li>
          <li>
            Under hostnames, add every website address where people sign up to
            your app, and <code>localhost</code> if you want to test there.
          </li>
          <li>Copy the site key and the secret key here.</li>
        </ol>
        <Input
          label="Site key"
          placeholder="0x4AAAAAAA…"
          value={siteKey}
          onChange={(e) => setSiteKey(e.target.value)}
          disabled={busy}
          autoComplete="off"
          spellCheck={false}
        />
        <Input
          label="Secret key"
          type="password"
          placeholder={
            settings.hasSecretKey
              ? "Saved. Enter a new one to replace it."
              : "0x4AAAAAAA…"
          }
          value={secretKey}
          onChange={(e) => setSecretKey(e.target.value)}
          disabled={busy}
          autoComplete="new-password"
        />
        {error && (
          <p role="alert" className="text-caption text-[var(--color-danger)]">
            {error}
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <Button
            disabled={busy || !keysChanged || !siteKey.trim()}
            onClick={() =>
              void save(
                {
                  siteKey: siteKey.trim(),
                  ...(secretKey.trim() ? { secretKey: secretKey.trim() } : {}),
                },
                "Turnstile keys saved"
              )
            }
          >
            Save keys
          </Button>
          {settings.siteKey && (
            <Button
              variant="ghost"
              disabled={busy}
              onClick={() =>
                void save({ siteKey: null }, "Turnstile keys removed")
              }
            >
              Remove keys
            </Button>
          )}
        </div>
      </div>
    </Card>
  );
}
