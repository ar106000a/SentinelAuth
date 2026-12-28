"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Check, Terminal } from "lucide-react";
import { Snippet } from "@/components/marketing/Snippet";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import {
  ApiError,
  fetchTenantKeys,
  fetchTenantSettings,
  updateTenantSettings,
  type TenantKeys,
} from "@/lib/api";
import { setupCommand } from "@/lib/setup-command";

/** Where a new Next.js project runs while it is being built. */
const LOCAL = "http://localhost:3000";

/**
 * The one command that adds sign-in to an app, with this tenant's key in it.
 * Shows nothing until the keys are there: the rest of the page doesn't need it.
 */
export function SetupCommand({ keys: given }: { keys?: TenantKeys }) {
  const [loaded, setLoaded] = useState<TenantKeys | null>(null);
  const [allowed, setAllowed] = useState<boolean | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!given) {
      fetchTenantKeys()
        .then(setLoaded)
        .catch(() => {});
    }
    fetchTenantSettings()
      .then((s) => setAllowed(s.allowedOrigins.includes(LOCAL)))
      .catch(() => {});
  }, [given]);

  const keys = given ?? loaded;
  if (!keys) return null;

  const allow = async () => {
    setSaving(true);
    setError(null);
    try {
      // The list is saved as a whole, so start from what it is now.
      const { allowedOrigins } = await fetchTenantSettings();
      if (!allowedOrigins.includes(LOCAL)) {
        await updateTenantSettings({
          allowedOrigins: [...allowedOrigins, LOCAL],
        });
      }
      setAllowed(true);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "Couldn't save. Check your connection and try again."
      );
    } finally {
      setSaving(false);
    }
  };

  const command = setupCommand(keys.publishableKey, keys.jwksUrl);
  return (
    <Card className="p-6">
      <div className="flex items-start gap-3">
        <Terminal
          className="mt-0.5 h-5 w-5 shrink-0 text-[var(--color-text-secondary)]"
          aria-hidden="true"
        />
        <div>
          <h2 className="text-body font-medium text-[var(--color-text-primary)]">
            Add sign-in with one command
          </h2>
          <p className="text-caption mt-1 max-w-md">
            Run it in your project, or in an empty folder for a new Next.js app.
            Your key is already in it. It only adds files and never replaces
            yours.
          </p>
        </div>
      </div>
      <Snippet file="Terminal" code={command} />

      {allowed === false && (
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-sm)] border border-[var(--color-border)] p-3">
          <p className="text-caption min-w-0 flex-1 basis-56">
            Your app runs on <code className="text-data">{LOCAL}</code> while
            you build it. Allow that address first. For another one, use{" "}
            <Link
              href="/app/settings"
              className="text-[var(--color-text-primary)] underline underline-offset-2"
            >
              Settings
            </Link>
            .
          </p>
          <Button variant="secondary" onClick={allow} disabled={saving}>
            {saving ? "Saving…" : "Allow it"}
          </Button>
        </div>
      )}
      {allowed && (
        <p className="text-caption mb-5 flex items-center gap-1.5">
          <Check className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>
            <code className="text-data">{LOCAL}</code> is allowed.
          </span>
        </p>
      )}
      {error && (
        <p
          role="alert"
          className="text-caption mb-5 text-[var(--color-danger)]"
        >
          {error}
        </p>
      )}

      <p className="text-caption">
        Working with an AI assistant such as Claude Code or Cursor? Give it
        this:
      </p>
      <div className="[&>*]:mb-0 [&>*]:mt-2">
        <Snippet
          language="text"
          file="Prompt"
          code={`Run "${command}" in this project, then do what SENTINELAUTH.md says.`}
        />
      </div>
    </Card>
  );
}
