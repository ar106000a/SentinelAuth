"use client";
import {
  SentinelAuthMfaDisable,
  SentinelAuthMfaSetup,
  SentinelAuthRecoveryCodes,
  useSentinelAuth,
} from "@sentinelauth/react";
import Link from "next/link";
import { useEffect, useState } from "react";

export default function SecurityPage() {
  const { getMfaStatus } = useSentinelAuth();
  const [mfa, setMfa] = useState<"loading" | "on" | "off" | "error">("loading");

  useEffect(() => {
    getMfaStatus()
      .then(({ mfaEnabled }) => setMfa(mfaEnabled ? "on" : "off"))
      .catch(() => setMfa("error"));
  }, [getMfaStatus]);

  return (
    <main style={{ width: "100%", maxWidth: 400, margin: "4rem auto" }}>
      <h1>Two-factor authentication</h1>
      {mfa === "loading" && <p>Loading…</p>}
      {mfa === "error" && (
        <p>Couldn&apos;t load this. Reload the page to try again.</p>
      )}
      {mfa === "off" && (
        <>
          <p>Ask for a code from an authenticator app each time you sign in.</p>
          <SentinelAuthMfaSetup onSuccess={() => setMfa("on")} />
        </>
      )}
      {mfa === "on" && (
        <>
          <p>It&apos;s on. Recovery codes let you in if you lose your phone.</p>
          <SentinelAuthRecoveryCodes />
          <p>To turn it off, enter your password and a current code.</p>
          <SentinelAuthMfaDisable onSuccess={() => setMfa("off")} />
        </>
      )}
      <p>
        <Link href="/dashboard">Back to the dashboard</Link>
      </p>
    </main>
  );
}
