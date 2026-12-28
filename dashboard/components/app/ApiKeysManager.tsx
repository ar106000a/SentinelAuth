"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  FileCode2,
  Globe,
  KeyRound,
  ShieldCheck,
} from "lucide-react";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Dialog } from "@/components/ui/Dialog";
import { Skeleton } from "@/components/ui/Skeleton";
import { CopyableField, SecretReveal } from "@/components/ui/SecretReveal";
import {
  ApiError,
  fetchTenantKeys,
  revokePreviousSecretKey,
  rollPublishableKey,
  rollSecretKey,
  rotateSigningKey,
  type TenantKeys,
} from "@/lib/api";
import { SetupCommand } from "@/components/app/SetupCommand";
import { Snippet } from "@/components/marketing/Snippet";
import { publicApiUrl } from "@/lib/setup-command";
import { useToast } from "@/lib/toast";

type Action = "secret" | "old-secret" | "publishable" | "signing";

const CONFIRM: Record<
  Action,
  { title: string; description: string; label: string; danger: boolean }
> = {
  secret: {
    title: "Roll the secret key?",
    description:
      "You get a new secret key, shown once. The current one keeps working for 24 hours, so you can update your server without downtime. No one is signed out.",
    label: "Roll secret key",
    danger: false,
  },
  "old-secret": {
    title: "Turn off the old secret key?",
    description:
      "It stops working right away, and so does any server that still uses it. Do this if the old key leaked. No one is signed out.",
    label: "Turn off old key",
    danger: true,
  },
  publishable: {
    title: "Roll the publishable key?",
    description:
      "You get a new publishable key. The current one keeps working for 24 hours while you redeploy your app. No one is signed out.",
    label: "Roll publishable key",
    danger: false,
  },
  signing: {
    title: "Rotate the signing key?",
    description:
      "Every end user of your app is signed out immediately, and your backend must switch to the new public key to verify tokens. Only do this if the signing key may be compromised. Your API keys don't change.",
    label: "Rotate and sign everyone out",
    danger: true,
  },
};

/** The quickstart's .env.local with this app's values. */
function envFile({ jwksUrl, publishableKey }: TenantKeys) {
  return [
    `NEXT_PUBLIC_SENTINEL_API_URL=${publicApiUrl(jwksUrl)}`,
    `NEXT_PUBLIC_SENTINEL_PUBLISHABLE_KEY=${publishableKey}`,
    `SENTINEL_JWKS_URL=${jwksUrl}`,
  ].join("\n");
}

function formatTime(value: string) {
  return new Date(value).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

const DAY = 24 * 60 * 60 * 1000;

function LegacyBanner({
  keys,
  loadedAt,
}: {
  keys: TenantKeys;
  /** When the keys were fetched; "recent" is measured from then. */
  loadedAt: number;
}) {
  if (!keys.legacyKeysUntil) return null;
  const until = formatTime(keys.legacyKeysUntil);
  const usedRecently =
    keys.legacyBrowserUseAt &&
    loadedAt - new Date(keys.legacyBrowserUseAt).getTime() < 7 * DAY;

  return (
    <Card
      role={usedRecently ? "alert" : undefined}
      className="flex gap-3 border-[var(--color-risk-mid)]/40 p-5"
    >
      <AlertTriangle
        className="mt-0.5 h-5 w-5 shrink-0 text-[var(--color-warning)]"
        aria-hidden="true"
      />
      <div className="text-body space-y-1">
        <p className="font-medium text-[var(--color-text-primary)]">
          {usedRecently
            ? "Your app is sending its secret key from the browser"
            : "Secret keys still work from browsers until " + until}
        </p>
        <p className="text-[var(--color-text-secondary)]">
          {usedRecently
            ? `Browsers stop accepting it on ${until}. Put the publishable key below in your front end (the SDK's publishableKey option), redeploy, then roll your secret key: the current one has been visible in your app's code.`
            : "After that, browser code must use the publishable key. If your app still sends the secret key, switch it to the publishable key below."}
        </p>
      </div>
    </Card>
  );
}

export function ApiKeysManager() {
  const { toast } = useToast();
  const [keys, setKeys] = useState<TenantKeys | null>(null);
  const [loadedAt, setLoadedAt] = useState(0);
  const [loadError, setLoadError] = useState(false);
  const [confirming, setConfirming] = useState<Action | null>(null);
  const [busy, setBusy] = useState(false);
  const [newSecret, setNewSecret] = useState<string | null>(null);

  // State is only set once the request settles, never synchronously in the
  // effect, so loading doesn't cascade renders.
  const load = useCallback(() => {
    fetchTenantKeys()
      .then((k) => {
        setKeys(k);
        setLoadedAt(Date.now());
        setLoadError(false);
      })
      .catch(() => setLoadError(true));
  }, []);

  useEffect(load, [load]);

  const run = async (action: Action) => {
    setBusy(true);
    try {
      if (action === "secret") {
        const { secretKey } = await rollSecretKey();
        setNewSecret(secretKey);
      } else if (action === "old-secret") {
        await revokePreviousSecretKey();
        toast({ variant: "success", title: "Old secret key turned off" });
      } else if (action === "publishable") {
        await rollPublishableKey();
        toast({
          variant: "success",
          title: "Publishable key rolled",
          description: "The previous key works for 24 more hours.",
        });
      } else {
        const { revokedSessions } = await rotateSigningKey();
        toast({
          variant: "success",
          title: "Signing key rotated",
          description: `${revokedSessions} session${revokedSessions === 1 ? "" : "s"} signed out. Update the public key on your backend.`,
        });
      }
      setConfirming(null);
      load();
    } catch (err) {
      toast({
        variant: "danger",
        title: "Couldn't update the key",
        description:
          err instanceof ApiError
            ? err.message
            : "Check your connection and try again.",
      });
    } finally {
      setBusy(false);
    }
  };

  if (newSecret) {
    return (
      <Card className="p-6">
        <SecretReveal
          warning="This secret key will not be shown again. Put it in your server's environment now, never in browser code or source control. The previous secret key works for 24 more hours; if it leaked, turn it off on the next screen."
          acknowledgeLabel="Done"
          fields={[{ label: "New secret key", value: newSecret }]}
          onAcknowledge={() => {
            setNewSecret(null);
            toast({ variant: "success", title: "Secret key rolled" });
          }}
        />
      </Card>
    );
  }

  if (loadError) {
    return (
      <Card className="space-y-3 p-6">
        <p className="text-body">Couldn&apos;t load your keys.</p>
        <Button variant="secondary" onClick={load}>
          Try again
        </Button>
      </Card>
    );
  }

  if (!keys) {
    return (
      <div className="space-y-4" aria-busy="true">
        <Skeleton className="h-40 w-full" />
        <Skeleton className="h-32 w-full" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  }

  const confirm = confirming ? CONFIRM[confirming] : null;

  return (
    <>
      <div className="space-y-4">
        <LegacyBanner keys={keys} loadedAt={loadedAt} />

        <SetupCommand keys={keys} />

        <Card className="p-6">
          <KeyHeading
            icon={<FileCode2 />}
            title="Values for your app"
            body={
              <>
                Everything the{" "}
                <Link
                  href="/quickstart"
                  className="text-[var(--color-text-primary)] underline underline-offset-2"
                >
                  quickstart
                </Link>{" "}
                needs, filled in for this app. Copy it into your project; none
                of it is secret.
              </>
            }
          />
          <div className="[&>*]:mb-0">
            <Snippet file=".env.local" code={envFile(keys)} language="env" />
          </div>
        </Card>

        <Card className="space-y-4 p-6">
          <KeyHeading
            icon={<Globe />}
            title="Publishable key"
            body={
              <>
                For browser code: pass it to the SDK as{" "}
                <code className="text-data">publishableKey</code>. Safe to
                expose. It only works from the allowed origins in{" "}
                <Link
                  href="/app/settings"
                  className="text-[var(--color-text-primary)] underline underline-offset-2"
                >
                  Settings
                </Link>
                .
              </>
            }
          />
          <CopyableField label="Publishable key" value={keys.publishableKey} />
          {keys.previousPublishableKeyExpiresAt && (
            <p className="text-caption">
              The previous publishable key works until{" "}
              {formatTime(keys.previousPublishableKeyExpiresAt)}.
            </p>
          )}
          <Button
            variant="secondary"
            onClick={() => setConfirming("publishable")}
          >
            Roll publishable key
          </Button>
        </Card>

        <Card className="space-y-4 p-6">
          <KeyHeading
            icon={<KeyRound />}
            title="Secret key"
            body="For your server only: never put it in browser or mobile code. It is shown once when created; we keep only a hash, so roll it if it is lost or may have leaked."
          />
          {keys.previousSecretKeyExpiresAt && (
            <p className="text-caption">
              The previous secret key works until{" "}
              {formatTime(keys.previousSecretKeyExpiresAt)}. If it leaked, turn
              it off now.
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" onClick={() => setConfirming("secret")}>
              Roll secret key
            </Button>
            {keys.previousSecretKeyExpiresAt && (
              <Button
                variant="danger"
                onClick={() => setConfirming("old-secret")}
              >
                Turn off old key
              </Button>
            )}
          </div>
        </Card>

        <Card className="space-y-4 p-6">
          <KeyHeading
            icon={<ShieldCheck />}
            title="Token verification key"
            body={
              <>
                Your backend verifies access tokens with this public key (RS256,
                issuer <code className="text-data">sentinelauth</code>
                ). Point your JWT library at the JWKS URL and it picks up a
                rotated key by itself. Your tenant ID is the part after{" "}
                <code className="text-data">/tenants/</code>. All of this is
                public.
              </>
            }
          />
          <CopyableField label="JWKS URL" value={keys.jwksUrl} />
          <CopyableField label="Public key (PEM)" value={keys.publicKey} />
          <div className="border-t border-[var(--color-border)] pt-4">
            <p className="text-caption mb-3">
              Rotating the signing key signs every user out. Only needed if the
              key may be compromised.
            </p>
            <Button variant="danger" onClick={() => setConfirming("signing")}>
              Rotate signing key
            </Button>
          </div>
        </Card>
      </div>

      <Dialog
        open={confirming !== null}
        onOpenChange={(open) => !open && setConfirming(null)}
        title={confirm?.title ?? ""}
        description={confirm?.description}
      >
        <div className="flex justify-end gap-2 pt-2">
          <Button
            variant="ghost"
            onClick={() => setConfirming(null)}
            disabled={busy}
          >
            Cancel
          </Button>
          <Button
            variant={confirm?.danger ? "danger" : "primary"}
            onClick={() => confirming && run(confirming)}
            disabled={busy}
          >
            {busy ? "Working…" : confirm?.label}
          </Button>
        </div>
      </Dialog>
    </>
  );
}

function KeyHeading({
  icon,
  title,
  body,
}: {
  icon: React.ReactElement;
  title: string;
  body: React.ReactNode;
}) {
  return (
    <div className="flex items-start gap-3">
      <span
        className="mt-0.5 shrink-0 text-[var(--color-text-secondary)] [&>svg]:h-5 [&>svg]:w-5"
        aria-hidden="true"
      >
        {icon}
      </span>
      <div>
        <h2 className="text-body font-medium text-[var(--color-text-primary)]">
          {title}
        </h2>
        <p className="text-caption mt-1 max-w-md">{body}</p>
      </div>
    </div>
  );
}
