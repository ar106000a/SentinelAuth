"use client";

import {
  SentinelAuthMfaDisable,
  SentinelAuthMfaSetup,
  useSentinelAuth,
  type SentinelAuthMfaSetupHandle,
} from "@sentinelauth/react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Notice } from "../../components/AuthShell";
import { Card, PageHeader, buttonPrimary, buttonSecondary } from "../../components/ui";
import { useSession } from "../../lib/session";
import { useWorkspace } from "../../lib/store";

type MfaView = "idle" | "setup" | "disable";

export default function SettingsPage() {
  const { user } = useSession();
  const { reset } = useWorkspace(user?.id);
  if (!user) return null;

  return (
    <>
      <PageHeader title="Settings" subtitle="Your account, sign-in security and active session." />
      <div className="space-y-6">
        <Section title="Profile" description="Comes from your SentinelAuth identity.">
          <dl className="grid gap-4 text-sm sm:grid-cols-2">
            <Field label="Email" value={user.email} />
            <Field label="Email status" value={user.isVerified ? "Verified" : "Not verified"} />
            <Field label="User ID" value={<span className="font-mono text-xs">{user.id}</span>} />
          </dl>
        </Section>

        <TwoFactorSection userId={user.id} />

        <SessionSection />

        <Section title="Demo data" description="Invoices and clients in this demo are stored in your browser.">
          <button className={buttonSecondary} onClick={reset}>Reset sample data</button>
        </Section>
      </div>
    </>
  );
}

function TwoFactorSection({ userId }: { userId: string }) {
  const setupRef = useRef<SentinelAuthMfaSetupHandle>(null);
  const [view, setView] = useState<MfaView>("idle");
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  // The access token doesn't say whether 2FA is on, so the app remembers
  // the last outcome it saw. The SentinelAuth API is the source of truth:
  // it rejects setup when 2FA is already on, and disable when it is off.
  const hintKey = `ledgerline_mfa_${userId}`;

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- hydrating from localStorage
    setEnabled(localStorage.getItem(hintKey) === "on");
  }, [hintKey]);

  const remember = (on: boolean) => {
    localStorage.setItem(hintKey, on ? "on" : "off");
    setEnabled(on);
    setView("idle");
  };

  async function startSetup() {
    setMessage(null);
    setView("setup");
    // The component waits for an explicit start() so the QR code (and its
    // secret) is only requested when the user asks for it.
    await setupRef.current?.start();
  }

  return (
    <Section
      title="Two-factor authentication"
      description="Require a code from an authenticator app (1Password, Google Authenticator, Authy) when you sign in."
      badge={
        enabled === null ? null : enabled ? (
          <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-700">On</span>
        ) : (
          <span className="rounded-full bg-stone-100 px-2 py-0.5 text-xs font-medium text-stone-600">Off</span>
        )
      }
    >
      {message && <div className="mb-4"><Notice tone="success">{message}</Notice></div>}

      {view === "idle" && (
        <div className="flex flex-wrap items-center gap-4">
          {enabled ? (
            <button className={buttonSecondary} onClick={() => { setMessage(null); setView("disable"); }}>
              Turn off 2FA
            </button>
          ) : (
            <>
              <button className={buttonPrimary} onClick={startSetup}>Set up 2FA</button>
              {/* Escape hatch: the "Off" badge is a local hint, so 2FA may
                  already be on (e.g. enabled from another browser). */}
              <button className="text-sm text-muted hover:text-foreground hover:underline" onClick={() => { setMessage(null); setView("disable"); }}>
                Already on? Turn it off
              </button>
            </>
          )}
        </div>
      )}

      {/* Kept mounted (hidden) so the ref exists before start() is called. */}
      <div className={view === "setup" ? "sentinel-theme max-w-sm" : "hidden"}>
        <SentinelAuthMfaSetup
          ref={setupRef}
          onSuccess={() => {
            remember(true);
            setMessage("Two-factor authentication is on. You'll be asked for a code next time you sign in.");
          }}
        />
        <button className="mt-3 text-sm text-muted hover:text-foreground" onClick={() => setView("idle")}>Cancel</button>
      </div>

      {view === "disable" && (
        <div className="sentinel-theme max-w-sm">
          <p className="mb-4 text-sm text-muted">Confirm with your password and a current code from your authenticator app.</p>
          <SentinelAuthMfaDisable
            onSuccess={() => {
              remember(false);
              setMessage("Two-factor authentication is off.");
            }}
          />
          <button className="mt-3 text-sm text-muted hover:text-foreground" onClick={() => setView("idle")}>Cancel</button>
        </div>
      )}
    </Section>
  );
}

function SessionSection() {
  const { getAccessToken, getTransportState, refresh } = useSentinelAuth();
  const { user, sync } = useSession();
  const [now, setNow] = useState(() => Date.now());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  const transport = getTransportState();
  const expiresIn = user?.expiresAt ? Math.max(0, Math.round((user.expiresAt - now) / 1000)) : null;
  const hasToken = Boolean(getAccessToken());

  async function renew() {
    setBusy(true);
    setError(null);
    try {
      await refresh();
      sync();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not refresh the session.");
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
            !hasToken ? "None" : expiresIn === 0 ? "Expired (renews on next request)" : `Expires in ${formatSeconds(expiresIn)}`
          }
        />
        <Field
          label="Refresh token storage"
          value={transport.marker === "cookie" ? "HttpOnly cookie" : "Browser storage"}
        />
        <Field label="Auth host" value={transport.hostUrl ?? "SentinelAuth API"} />
      </dl>
      {transport.marker === "body" && (
        <p className="mt-4 text-xs leading-5 text-muted">
          Your workspace admin can move refresh tokens into HttpOnly cookies by connecting a custom auth domain in the
          SentinelAuth dashboard. Existing sessions switch over automatically.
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

function Section({ title, description, badge, children }: { title: string; description: string; badge?: ReactNode; children: ReactNode }) {
  return (
    <Card className="grid gap-6 p-6 md:grid-cols-[1fr_2fr]">
      <div>
        <h2 className="flex items-center gap-2 font-medium">{title}{badge}</h2>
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
