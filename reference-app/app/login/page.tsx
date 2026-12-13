"use client";

import { SentinelAuthLoginFlow, useAuth } from "@sentinelauth/react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { AuthShell, FormSkeleton, Notice } from "../components/AuthShell";
import { useFlash } from "../lib/useFlash";

const FLASH: Record<
  string,
  { tone: "success" | "warn" | "info"; text: string }
> = {
  registered: {
    tone: "success",
    text: "Email verified. Sign in to set up your workspace.",
  },
  reset: {
    tone: "success",
    text: "Password updated. Sign in with your new password.",
  },
  expired: { tone: "warn", text: "Your session ended. Please sign in again." },
  "signed-out": { tone: "info", text: "You've been signed out." },
};

export default function LoginPage() {
  const router = useRouter();
  const { status } = useAuth();
  const flash = useFlash();

  // Already signed in (session restored silently by the SDK): skip the form.
  useEffect(() => {
    if (status === "authenticated") router.replace("/dashboard");
  }, [status, router]);

  const notice = flash && FLASH[flash];

  return (
    <AuthShell
      title="Welcome back"
      subtitle="Sign in to send invoices and track payments."
      notice={notice && <Notice tone={notice.tone}>{notice.text}</Notice>}
      footer={
        <>
          New to Ledgerline?{" "}
          <Link
            href="/register"
            className="font-medium text-brand hover:underline"
          >
            Create a free account
          </Link>
        </>
      }
    >
      {status === "unauthenticated" ? (
        <SentinelAuthLoginFlow
          onSuccess={() => router.replace("/dashboard")}
          onForgotPassword={() => router.push("/forgot-password")}
        />
      ) : (
        <FormSkeleton />
      )}
    </AuthShell>
  );
}
