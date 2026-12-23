"use client";

import { useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import {
  PasswordFields,
  MIN_PASSWORD_LENGTH,
} from "@/components/auth/PasswordFields";
import { registerTenant, ApiError } from "@/lib/api";
import { setPendingSignup } from "@/lib/pending-signup";
import { useBotCheck } from "@/lib/use-bot-check";

export function RegisterForm() {
  const router = useRouter();
  const [name, setName] = useState("");
  const [adminEmail, setAdminEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const botCheckRef = useRef<HTMLDivElement>(null);
  const botCheck = useBotCheck(botCheckRef);

  /** Copy for the refusals this form can explain better than the API. */
  const errorMessage = (err: unknown): string => {
    if (!(err instanceof ApiError)) return "Something went wrong. Try again.";
    if (err.code === "RATE_LIMITED") {
      return "Too many sign-ups from your network. Try again in a few minutes.";
    }
    if (err.code === "BOT_CHECK_FAILED" && botCheck.state() === "not_loaded") {
      return "The bot check couldn't load. Turn off any ad blocker for this page, then reload it.";
    }
    return err.message;
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);

    if (password.length < MIN_PASSWORD_LENGTH) {
      setError(`Password must be at least ${MIN_PASSWORD_LENGTH} characters.`);
      return;
    }
    if (password !== confirmPassword) {
      setError("Passwords don't match.");
      return;
    }

    setSubmitting(true);
    try {
      const botCheckToken = await botCheck.answer();
      if (botCheck.state() === "needs_click") {
        setError("Tick the box above to continue.");
        setSubmitting(false);
        return;
      }
      await registerTenant(name, adminEmail, password, botCheckToken);
      setPendingSignup({ email: adminEmail, password, name });
      router.push(`/register/verify?email=${encodeURIComponent(adminEmail)}`);
    } catch (err) {
      setError(errorMessage(err));
      botCheck.reset();
      setSubmitting(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <Input
        label="Company name"
        autoComplete="organization"
        required
        value={name}
        onChange={(e) => setName(e.target.value)}
      />
      <Input
        label="Work email"
        type="email"
        autoComplete="email"
        required
        value={adminEmail}
        onChange={(e) => setAdminEmail(e.target.value)}
      />
      <PasswordFields
        password={password}
        onPasswordChange={setPassword}
        confirmPassword={confirmPassword}
        onConfirmPasswordChange={setConfirmPassword}
        disabled={submitting}
      />

      <div ref={botCheckRef} />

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
        {submitting ? "Creating account…" : "Create your tenant"}
      </Button>

      <p className="text-caption text-center">
        By creating an account you agree to the{" "}
        <Link
          href="/terms"
          className="text-[var(--color-text-primary)] underline underline-offset-2"
        >
          Terms of Service
        </Link>{" "}
        and{" "}
        <Link
          href="/privacy"
          className="text-[var(--color-text-primary)] underline underline-offset-2"
        >
          Privacy Policy
        </Link>
        .
      </p>
    </form>
  );
}
