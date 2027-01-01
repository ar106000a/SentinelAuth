"use client";

import { useState, type FormEvent, type ReactNode } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/Button";
import { SecretReveal } from "@/components/ui/SecretReveal";
import { PlainTitle } from "@/components/shell/PlainPage";
import { OtpInput } from "@/components/auth/OtpInput";
import {
  verifyTenantEmail,
  ApiError,
  type TenantVerifyResult,
} from "@/lib/api";

const messageOf = (err: unknown) =>
  err instanceof ApiError ? err.message : "Something went wrong. Try again.";

interface VerifyEmailFlowProps {
  email: string;
  /** What was typed on the way here. It becomes the account's. */
  password?: string;
  name?: string;
  /** What the API said about the code on the way here. */
  message?: string;
  /** Asks for a new code and returns what to tell the person. */
  resend?: () => Promise<string>;
  onDone: () => void;
  doneLabel: string;
  /** One or two sentences under the title. */
  children: ReactNode;
}

export function VerifyEmailFlow({
  email,
  password,
  name,
  message,
  resend,
  onDone,
  doneLabel,
  children,
}: VerifyEmailFlowProps) {
  const [otp, setOtp] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(message ?? null);
  const [busy, setBusy] = useState<"verify" | "resend" | null>(null);
  const [result, setResult] = useState<TenantVerifyResult | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setStatus(null);
    setBusy("verify");
    try {
      setResult(await verifyTenantEmail(email, otp, { password, name }));
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(null);
    }
  };

  const handleResend = async () => {
    if (!resend) return;
    setError(null);
    setStatus(null);
    setBusy("resend");
    try {
      setStatus(await resend());
      setOtp("");
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(null);
    }
  };

  if (result) {
    return (
      <>
        <PlainTitle title="Save your keys">Your email is confirmed.</PlainTitle>
        <SecretReveal
          warning="The secret key will not be shown again. Store it in your server's environment now, never in browser code or source control. The publishable key and public key stay visible under API keys."
          acknowledgeLabel={doneLabel}
          fields={[
            {
              label: "Publishable key (browser code)",
              value: result.publishableKey,
            },
            { label: "Secret key (your server only)", value: result.secretKey },
            {
              label: "Public key (verify access tokens)",
              value: result.publicKey,
            },
          ]}
          onAcknowledge={onDone}
        />
      </>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <PlainTitle title="Verify your email">{children}</PlainTitle>

      <OtpInput value={otp} onChange={setOtp} disabled={busy !== null} />

      {error && (
        <p role="alert" className="text-caption text-[var(--color-danger)]">
          {error}
        </p>
      )}
      {status && (
        <p
          role="status"
          className="text-caption text-[var(--color-text-primary)]"
        >
          {status}
        </p>
      )}

      <Button
        type="submit"
        variant="primary"
        className="w-full"
        disabled={busy !== null || otp.length !== 6}
      >
        {busy === "verify" ? "Verifying…" : "Verify email"}
      </Button>

      <p className="text-caption text-center">
        No code? Check your spam folder, or{" "}
        {resend ? (
          <button
            type="button"
            onClick={handleResend}
            disabled={busy !== null}
            className="text-[var(--color-text-primary)] underline underline-offset-2 disabled:opacity-60"
          >
            {busy === "resend" ? "sending…" : "send a new one"}
          </button>
        ) : (
          <Link
            href="/login"
            className="text-[var(--color-text-primary)] underline underline-offset-2"
          >
            sign in to get a new one
          </Link>
        )}
        .
      </p>
    </form>
  );
}
