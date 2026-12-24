"use client";

import {
  SentinelAuthMfaDisable,
  SentinelAuthMfaSetup,
  SentinelAuthRecoveryCodes,
  useAuth,
  useSentinelAuth,
} from "@sentinelauth/react";
import { useEffect, useState, type ReactNode } from "react";
import { Notice } from "../../components/AuthShell";
import { Card, PageHeader, buttonSecondary } from "../../components/ui";
import { useWorkspace } from "../../lib/store";

type MfaView = "idle" | "disable";

export default function SettingsPage() {
  const { user } = useAuth();
  const { reset } = useWorkspace(user?.id);
  if (!user) return null;

  return (
    <>
      <PageHeader
        title="Settings"
        subtitle="Your account, sign-in security and active session."
      />
      <div className="space-y-6">
        <Section
          title="Profile"
          description="Comes from your SentinelAuth identity."
        >
          <dl className="grid gap-4 text-sm sm:grid-cols-2">
            <Field label="Email" value={user.email} />
            <Field
              label="Email status"
              value={user.isVerified ? "Verified" : "Not verified"}
            />
            <Field
              label="User ID"
              value={<span className="font-mono text-xs">{user.id}</span>}
            />
          </dl>
        </Section>

        <TwoFactorSection />

        <SessionSection />

        <Section
          title="Demo data"
          description="Invoices and clients in this demo are stored in your browser."
        >
          <button className={buttonSecondary} onClick={reset}>
            Reset sample data
          </button>
        </Section>
      </div>
    </>
  );
}

function TwoFactorSection() {
  const { getMfaStatus } = useSentinelAuth();
  const [view, setView] = useState<MfaView>("idle");
  // null until SentinelAuth answers (or if it can't be reached).
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  // Asked from the API, so every device and domain shows the same answer.
  useEffect(() => {
    let cancelled = false;
    getMfaStatus()
      .then(({ mfaEnabled }) => {
        if (!cancelled) setEnabled(mfaEnabled);
      })
      .catch(() => {
        // Unknown: the section still offers both setup and "turn it off".
      });
    return () => {
      cancelled = true;
    };
  }, [getMfaStatus]);

  const remember = (on: boolean) => {
    setEnabled(on);
    setView("idle");
  };
  const open = (next: MfaView) => {
    setMessage(null);
    setView(next);
  };

  return (
    <Section
      title="Two-factor authentication"
      description="Require a code from an authenticator app (1Password, Google Authenticator, Authy) when you sign in."
      badge={
        enabled === null ? null : enabled ? (
          <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-700">
            On
          </span>
        ) : (
          <span className="rounded-full bg-stone-100 px-2 py-0.5 text-xs font-medium text-stone-600">
            Off
          </span>
        )
      }
    >
      {message && (
        <div className="mb-4">
          <Notice tone="success">{message}</Notice>
        </div>
      )}

      {view === "idle" && (
        <div className="flex flex-wrap items-center gap-4">
          {enabled ? (
            <div className="w-full max-w-sm space-y-4">
              {/* How many are left, and a button to make new ones. */}
              <SentinelAuthRecoveryCodes
                onRenewed={() => setMessage("You have new recovery codes.")}
              />
              <button
                className={buttonSecondary}
                onClick={() => open("disable")}
              >
                Turn off 2FA
              </button>
            </div>
          ) : (
            <div className="w-full max-w-sm">
              {/* Shows its own "Set up authenticator app" button, then the QR code. */}
              <SentinelAuthMfaSetup
                onSuccess={() => {
                  remember(true);
                  setMessage(
                    "Two-factor authentication is on. You'll be asked for a code next time you sign in."
                  );
                }}
              />
              {/* Only when the status couldn't be loaded. */}
              {enabled === null && (
                <button
                  className="mt-3 text-sm text-muted hover:text-foreground hover:underline"
                  onClick={() => open("disable")}
                >
                  Already on? Turn it off
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {view === "disable" && (
        <div className="max-w-sm">
          <p className="mb-4 text-sm text-muted">
            Confirm with your password and a current code from your
            authenticator app.
          </p>
          <SentinelAuthMfaDisable
            onSuccess={() => {
              remember(false);
              setMessage("Two-factor authentication is off.");
            }}
          />
          <button
            className="mt-3 text-sm text-muted hover:text-foreground"
            onClick={() => setView("idle")}
          >
            Cancel
          </button>
        </div>
      )}
    </Section>
  );
}

function SessionSection() {
  const { getTransportState, refresh } = useSentinelAuth();
  const { user } = useAuth();
  const [now, setNow] = useState(() => Date.now());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  const transport = getTransportState();
  const expiresIn = user?.expiresAt
    ? Math.max(0, Math.round((user.expiresAt - now) / 1000))
    : null;
  const hasToken = Boolean(user);

  async function renew() {
    setBusy(true);
    setError(null);
    try {
      // The provider picks up the new token through the SDK's auth-change event.
      await refresh();
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Could not refresh the session."
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <Section
      title="Current session"
      description="Access tokens are short-lived and kept in memory only. The SDK renews them in the background using a refresh token."
    >
      <dl className="grid gap-4 text-sm sm:grid-cols-3">
        <Field
          label="Access token"
          value={
            !hasToken
              ? "None"
              : expiresIn === 0
                ? "Expired (renews on next request)"
                : `Expires in ${formatSeconds(expiresIn)}`
          }
        />
        <Field
          label="Refresh token storage"
          value={
            transport.marker === "cookie"
              ? "HttpOnly cookie"
              : "Browser storage"
          }
        />
        <Field
          label="Auth host"
          value={transport.hostUrl ?? "SentinelAuth API"}
        />
      </dl>
      {transport.marker === "body" && (
        <p className="mt-4 text-xs leading-5 text-muted">
          Your workspace admin can move refresh tokens into HttpOnly cookies by
          connecting a custom auth domain in the SentinelAuth dashboard.
          Existing sessions switch over automatically.
        </p>
      )}
      <div className="mt-5 flex items-center gap-3">
        <button className={buttonSecondary} onClick={renew} disabled={busy}>
          {busy ? "Renewing…" : "Renew access token now"}
        </button>
        {error && <span className="text-sm text-rose-700">{error}</span>}
      </div>
    </Section>
  );
}

function formatSeconds(s: number | null) {
  if (s === null) return "unknown";
  const m = Math.floor(s / 60);
  return m ? `${m}m ${String(s % 60).padStart(2, "0")}s` : `${s}s`;
}

function Section({
  title,
  description,
  badge,
  children,
}: {
  title: string;
  description: string;
  badge?: ReactNode;
  children: ReactNode;
}) {
  return (
    <Card className="grid gap-6 p-6 md:grid-cols-[1fr_2fr]">
      <div>
        <h2 className="flex items-center gap-2 font-medium">
          {title}
          {badge}
        </h2>
        <p className="mt-1 text-sm leading-6 text-muted">{description}</p>
      </div>
      <div>{children}</div>
    </Card>
  );
}

function Field({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="mt-1 break-all font-medium">{value}</dd>
    </div>
  );
}
