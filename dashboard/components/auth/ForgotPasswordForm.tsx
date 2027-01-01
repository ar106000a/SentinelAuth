"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { PlainLink, PlainTitle } from "@/components/shell/PlainPage";
import { requestTenantPasswordReset, ApiError } from "@/lib/api";

export function ForgotPasswordForm() {
  const [adminEmail, setAdminEmail] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [sent, setSent] = useState(false);

  const router = useRouter();

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await requestTenantPasswordReset(adminEmail);
      // Always the same success state, regardless of whether the API's
      // response implies the account existed — the API itself already
      // returns a generic message for exactly this reason (email
      // enumeration prevention), and the UI has to preserve that property
      // rather than quietly undoing it with a different look for a
      // different outcome.
      setSent(true);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "Something went wrong. Try again."
      );
      setSubmitting(false);
    }
  };

  if (sent) {
    return (
      <div role="status">
        <PlainTitle title="Check your email">
          If an account exists for{" "}
          <span className="break-words text-[var(--color-text-primary)]">
            {adminEmail}
          </span>
          , we&apos;ve sent a password reset code.
        </PlainTitle>
        <Button
          className="w-full"
          onClick={() =>
            router.push(
              `/reset-password?email=${encodeURIComponent(adminEmail)}`
            )
          }
        >
          I have my code
        </Button>
      </div>
    );
  }
  return (
    <>
      <PlainTitle title="Reset your password">
        Enter the email of your dashboard account and we&apos;ll send a reset
        code.
      </PlainTitle>
      <form onSubmit={handleSubmit} className="space-y-4">
        <Input
          label="Email"
          type="email"
          autoComplete="email"
          autoFocus
          required
          disabled={submitting}
          value={adminEmail}
          onChange={(e) => setAdminEmail(e.target.value)}
        />

        {error && (
          <p role="alert" className="text-caption text-[var(--color-danger)]">
            {error}
          </p>
        )}

        <Button
          type="submit"
          variant="primary"
          className="w-full"
          disabled={submitting}
        >
          {submitting ? "Sending…" : "Send reset code"}
        </Button>
      </form>
      <PlainLink href="/login" label="Back to sign in" />
    </>
  );
}
