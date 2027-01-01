"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { PlainLink, PlainTitle } from "@/components/shell/PlainPage";
import { VerifyEmailFlow } from "@/components/auth/VerifyEmailFlow";
import { SecondStep } from "@/components/two-factor/SecondStep";
import {
  ApiError,
  dashboardLogin,
  errorText,
  fetchDomainState,
  type DashboardLogin,
} from "@/lib/api";
import { useToast } from "@/lib/toast";

export function LoginForm() {
  const router = useRouter();
  const { toast } = useToast();
  const [adminEmail, setAdminEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  /** Set when the email must be confirmed first: what the API said about the code. */
  const [codeMessage, setCodeMessage] = useState<string | null>(null);

  /** Set when two-factor is on: the password was right, the code is next. */
  const [sessionChallenge, setSessionChallenge] = useState<string | null>(null);

  const signIn = async () => {
    setError(null);
    setSubmitting(true);
    try {
      const login = await dashboardLogin(adminEmail, password);
      if (login.mfaRequired) {
        setSessionChallenge(login.sessionChallenge);
        setSubmitting(false);
        return;
      }
      await openDashboard(login);
    } catch (err) {
      if (err instanceof ApiError && err.code === "EMAIL_NOT_VERIFIED") {
        setCodeMessage(err.message);
      } else {
        setError(errorText(err));
      }
      setSubmitting(false);
    }
  };

  const openDashboard = async (login: DashboardLogin) => {
    let destination = "/app";
    try {
      const skipKey = `sentinel_onboarding_domain_skipped:${login.tenantId}`;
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
    if (login.recoveryCodesLeft !== undefined) {
      toast({
        variant: "default",
        title: `Signed in with a recovery code: ${login.recoveryCodesLeft} left`,
        description: "Settings has your phone and codes.",
      });
    }
    router.push(destination);
    router.refresh();
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void signIn();
  };

  if (sessionChallenge) {
    return (
      <SecondStep
        sessionChallenge={sessionChallenge}
        onSignedIn={(login) => void openDashboard(login)}
        onRestart={() => {
          setSessionChallenge(null);
          setPassword("");
        }}
      />
    );
  }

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
        Confirm{" "}
        <span className="break-words text-[var(--color-text-primary)]">
          {adminEmail}
        </span>{" "}
        to finish signing in. The password you just entered will be your
        password.
      </VerifyEmailFlow>
    );
  }

  return (
    <>
      <PlainTitle title="Sign in">Open your SentinelAuth dashboard.</PlainTitle>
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
              className="text-caption underline underline-offset-[3px] hover:text-[var(--color-text-primary)]"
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
      <PlainLink
        question="Don't have an account?"
        href="/register"
        label="Sign up"
      />
    </>
  );
}
