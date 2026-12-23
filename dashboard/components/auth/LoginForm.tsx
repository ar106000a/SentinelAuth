"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { VerifyEmailFlow } from "@/components/auth/VerifyEmailFlow";
import { dashboardLogin, fetchDomainState, ApiError } from "@/lib/api";

// Copy tailored per error code rather than always showing the raw API
// message — the API's message is written for API consumers, not
// necessarily the friendliest thing to put in front of a human at a login
// form. Falls back to the raw message for anything not called out here.
function errorMessage(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.code === "RATE_LIMITED") {
      return "Too many wrong passwords. Wait 30 minutes, then try again.";
    }
    return err.message;
  }
  return "Something went wrong. Check your connection and try again.";
}

export function LoginForm() {
  const router = useRouter();
  const [adminEmail, setAdminEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  /** Set when the email must be confirmed first: what the API said about the code. */
  const [codeMessage, setCodeMessage] = useState<string | null>(null);

  const signIn = async () => {
    setError(null);
    setSubmitting(true);
    try {
      const loginRes = await dashboardLogin(adminEmail, password);
      let destination = "/app";
      try {
        const skipKey = `sentinel_onboarding_domain_skipped:${loginRes.tenantId}`;
        const skipped =
          typeof window !== "undefined" &&
          window.localStorage.getItem(skipKey) === "1";
        if (!skipped) {
          const domainState = await fetchDomainState({
            redirectOnAuthError: false,
          });
          if (!domainState.domain && domainState.status === "none") {
            destination = "/onboarding/domain";
          }
        }
      } catch {
        // Fallback to /app if domain state check fails
      }
      router.push(destination);
      router.refresh();
    } catch (err) {
      if (err instanceof ApiError && err.code === "EMAIL_NOT_VERIFIED") {
        setCodeMessage(err.message);
      } else {
        setError(errorMessage(err));
      }
      setSubmitting(false);
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void signIn();
  };

  if (codeMessage) {
    return (
      <VerifyEmailFlow
        email={adminEmail}
        password={password}
        message={codeMessage}
        resend={async () => {
          try {
            await dashboardLogin(adminEmail, password);
          } catch (err) {
            if (err instanceof ApiError && err.code === "EMAIL_NOT_VERIFIED") {
              return err.message;
            }
            throw err;
          }
          // Confirmed meanwhile, for example in another tab.
          setCodeMessage(null);
          void signIn();
          return "";
        }}
        doneLabel="Continue to the dashboard"
        onDone={() => {
          setCodeMessage(null);
          void signIn();
        }}
      >
        <div className="text-body space-y-2 text-[var(--color-text-secondary)]">
          <p>
            Confirm{" "}
            <span className="text-[var(--color-text-primary)] break-words">
              {adminEmail}
            </span>{" "}
            to finish signing in.
          </p>
          <p>The password you just entered will be your password.</p>
        </div>
      </VerifyEmailFlow>
    );
  }

  return (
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
      <div className="space-y-1.5">
        <div className="flex items-center justify-between">
          <label htmlFor="login-password" className="text-caption">
            Password
          </label>
          <Link
            href="/forgot-password"
            className="text-caption text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]"
          >
            Forgot password?
          </Link>
        </div>
        <Input
          id="login-password"
          type="password"
          autoComplete="current-password"
          required
          disabled={submitting}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
      </div>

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
        {submitting && (
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
        )}
        {submitting ? "Signing in…" : "Sign in"}
      </Button>
    </form>
  );
}
