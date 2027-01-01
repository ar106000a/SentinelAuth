"use client";

import { useCallback, useEffect, useState } from "react";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Switch } from "@/components/ui/Switch";
import { Input } from "@/components/ui/Input";
import {
  SettingRow,
  SettingRowError,
  SettingRowSkeleton,
} from "@/components/ui/SettingRow";
import { CopyableField } from "@/components/ui/SecretReveal";
import {
  fetchGoogleSignIn,
  updateGoogleSignIn,
  ApiError,
  type GoogleSignInSettings,
  type GoogleSignInUpdate,
} from "@/lib/api";
import { useToast } from "@/lib/toast";

/**
 * Settings → Sign in with Google: on/off, and the tenant's own Google OAuth
 * client (recommended; required when no shared client is offered). The
 * client secret is write-only.
 */
export function GoogleSignInCard() {
  const { toast } = useToast();
  const [settings, setSettings] = useState<GoogleSignInSettings | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);

  const load = useCallback(() => {
    fetchGoogleSignIn()
      .then((s) => {
        setLoadError(false);
        setSettings(s);
        setClientId(s.clientId ?? "");
      })
      .catch(() => setLoadError(true));
  }, []);
  useEffect(load, [load]);

  const save = async (update: GoogleSignInUpdate, done: string) => {
    setBusy(true);
    setError(null);
    try {
      const s = await updateGoogleSignIn(update);
      setSettings(s);
      setClientId(s.clientId ?? "");
      setClientSecret("");
      if (update.clientId !== undefined) setEditing(false);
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
    return <SettingRowError title="Sign in with Google" onRetry={load} />;
  }
  if (!settings) return <SettingRowSkeleton />;

  const ownClient = Boolean(settings.clientId && settings.hasClientSecret);
  const canEnable = ownClient || settings.sharedClientAvailable;
  const credentialsChanged =
    clientId.trim() !== (settings.clientId ?? "") || clientSecret.trim() !== "";

  return (
    <SettingRow
      title="Sign in with Google"
      badge={
        settings.enabled ? (
          <Badge variant="success">On</Badge>
        ) : canEnable ? (
          <Badge>Off</Badge>
        ) : (
          <Badge variant="warning">Needs your Google client</Badge>
        )
      }
      description={
        <>
          Shows &ldquo;Continue with Google&rdquo; in the sign-in component.
          Google sign-ins get the same risk check as passwords, so risky ones
          are still asked for a code.
        </>
      }
    >
      <div className="flex items-start justify-between gap-6">
        <p className="text-caption">
          {ownClient
            ? "Using your own Google client: Google shows your app's name and logo."
            : settings.sharedClientAvailable
              ? "Using SentinelAuth's shared Google client (beta): Google shows “SentinelAuth”. Add your own so it shows your app instead."
              : "Add your Google OAuth client to turn this on."}{" "}
          The button needs version 0.3.0 or later of our SDK. In your own
          sign-in form, add a button that calls <code>signInWithGoogle()</code>.
        </p>
        <Switch
          checked={settings.enabled}
          disabled={busy || (!settings.enabled && !canEnable)}
          onCheckedChange={(enabled) =>
            void save(
              { enabled },
              enabled ? "Google sign-in turned on" : "Google sign-in turned off"
            )
          }
          label="Sign in with Google"
        />
      </div>
      {error && (
        <p
          role="alert"
          className="text-caption mt-3 text-[var(--color-danger)]"
        >
          {error}
        </p>
      )}
      <Button
        variant="secondary"
        className="mt-4"
        aria-expanded={editing}
        aria-controls="google-client"
        onClick={() => setEditing((open) => !open)}
      >
        {editing ? "Close" : ownClient ? "Edit client" : "Set up"}
      </Button>

      <div
        id="google-client"
        hidden={!editing}
        className="mt-5 space-y-4 border-t border-[var(--color-border)] pt-5"
      >
        <h3 className="text-body font-semibold">Your Google OAuth client</h3>
        <ol className="text-caption list-decimal space-y-1 pl-5 text-[var(--color-text-secondary)]">
          <li>
            In Google Cloud Console, create an OAuth client of type &ldquo;Web
            application&rdquo;.
          </li>
          <li>Add this exact URL as an authorized redirect URI:</li>
        </ol>
        <CopyableField
          label="Authorized redirect URI"
          value={settings.redirectUri}
        />
        <Input
          label="Client ID"
          placeholder="1234567890-abc.apps.googleusercontent.com"
          value={clientId}
          onChange={(e) => setClientId(e.target.value)}
          disabled={busy}
          autoComplete="off"
          spellCheck={false}
        />
        <Input
          label="Client secret"
          type="password"
          placeholder={
            settings.hasClientSecret
              ? "Saved. Enter a new one to replace it."
              : "GOCSPX-…"
          }
          value={clientSecret}
          onChange={(e) => setClientSecret(e.target.value)}
          disabled={busy}
          autoComplete="new-password"
        />
        <div className="flex flex-wrap gap-2">
          <Button
            disabled={busy || !credentialsChanged || !clientId.trim()}
            onClick={() =>
              void save(
                {
                  clientId: clientId.trim(),
                  ...(clientSecret.trim()
                    ? { clientSecret: clientSecret.trim() }
                    : {}),
                },
                "Google client saved"
              )
            }
          >
            Save client
          </Button>
          {settings.clientId && (
            <Button
              variant="ghost"
              disabled={busy}
              onClick={() =>
                void save(
                  { clientId: null },
                  settings.sharedClientAvailable
                    ? "Back to the shared Google client"
                    : "Google client removed"
                )
              }
            >
              Remove client
            </Button>
          )}
        </div>
      </div>
    </SettingRow>
  );
}
