"use client";

import { useEffect, useState } from "react";
import { AlertTriangle } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { Dialog } from "@/components/ui/Dialog";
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

function formatTime(value: string) {
  return new Date(value).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

const OLD_SDK = "Older than 0.4.0, or unknown";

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
  const [confirming, setConfirming] = useState(false);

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

  const { enabled, oldSdkSeenAt, sdkVersions } = settings;
  const turnOn = () => save({ enabled: true }, "Bot check turned on");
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
          checked={enabled}
          disabled={busy || (!enabled && !hasKeys)}
          onCheckedChange={(on) => {
            if (!on) void save({ enabled: false }, "Bot check turned off");
            else if (oldSdkSeenAt) setConfirming(true);
            else void turnOn();
          }}
          label="Bot check on sign-ups"
        />
      </div>

      {enabled && oldSdkSeenAt ? (
        <div role="alert" className="flex gap-3">
          <AlertTriangle
            className="mt-0.5 h-5 w-5 shrink-0 text-[var(--color-risk-mid)]"
            aria-hidden="true"
          />
          <p className="text-caption text-[var(--color-text-primary)]">
            On, but someone used your app on {formatTime(oldSdkSeenAt)} with an
            SDK that is too old or that we can&apos;t identify. People using it
            can&apos;t sign up. Update your app to 0.4.0 or later.
          </p>
        </div>
      ) : (
        <p className="text-caption text-[var(--color-text-secondary)]">
          {enabled
            ? "On. Create a test account in your app to make sure sign-ups work."
            : hasKeys
              ? "Off. Your keys are saved."
              : "Add your Turnstile keys to turn this on. They are free."}
        </p>
      )}

      <div className="text-caption space-y-2 text-[var(--color-text-secondary)]">
        <p>
          Needs version 0.4.0 or later of <code>@sentinelauth/react</code> or{" "}
          <code>@sentinelauth/sdk</code>. If you built your own sign-up form,{" "}
          <a
            href="https://github.com/ar106000a/SentinelAuth/tree/main/sdk#bot-check-on-sign-ups"
            target="_blank"
            rel="noreferrer"
            className="text-[var(--color-text-primary)] underline underline-offset-2"
          >
            add the check to it
          </a>{" "}
          first.
        </p>
        {sdkVersions.length > 0 ? (
          <ul aria-label="SDK versions used in your app" className="space-y-1">
            {sdkVersions.slice(0, 3).map(({ version, lastSeenAt }) => (
              <li key={version ?? "old"}>
                <span className="text-[var(--color-text-primary)]">
                  {version ? `Version ${version}` : OLD_SDK}
                </span>
                : last used in your app {formatTime(lastSeenAt)}
              </li>
            ))}
          </ul>
        ) : (
          <p>
            We haven&apos;t seen your app&apos;s sign-in or sign-up form in use
            yet.
          </p>
        )}
      </div>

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

      <Dialog
        open={confirming}
        onOpenChange={setConfirming}
        title="Turn on the bot check anyway?"
        description={`Someone used your app on ${oldSdkSeenAt ? formatTime(oldSdkSeenAt) : ""} with an SDK older than 0.4.0, or one we can't identify. People using it won't be able to sign up. Update your app first, and turn this on a day later.`}
      >
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="ghost" onClick={() => setConfirming(false)}>
            Cancel
          </Button>
          <Button
            variant="danger"
            disabled={busy}
            onClick={() => void turnOn().then(() => setConfirming(false))}
          >
            Turn on anyway
          </Button>
        </div>
      </Dialog>
    </Card>
  );
}
