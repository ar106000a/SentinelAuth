"use client";

import { SentinelAuthLoginFlow } from "@sentinelauth/react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";
import { AuthShell, FormSkeleton, Notice } from "../components/AuthShell";
import { useSession } from "../lib/session";
import { useFlash } from "../lib/useFlash";

const FLASH: Record<string, { tone: "success" | "warn" | "info"; text: string }> = {
  registered: { tone: "success", text: "Email verified. Sign in to set up your workspace." },
  reset: { tone: "success", text: "Password updated. Sign in with your new password." },
  expired: { tone: "warn", text: "Your session expired. Please sign in again." },
  "signed-out": { tone: "info", text: "You've been signed out." },
};

export default function LoginPage() {
  const router = useRouter();
  const { status, sync } = useSession();
  const flash = useFlash();
  const wrapperRef = useRef<HTMLDivElement>(null);

  // Already signed in (session restored silently by the SDK): skip the form.
  useEffect(() => {
    if (status === "authenticated") router.replace("/dashboard");
  }, [status, router]);

  // The SDK's login form has its own "Forgot password?" link. It emits a
  // composed DOM event rather than navigating, so the host app owns routing.
  useEffect(() => {
    const el = wrapperRef.current;
    if (!el) return;
    const goToReset = () => router.push("/forgot-password");
    el.addEventListener("sentinel-forgot-password-requested", goToReset);
    return () => el.removeEventListener("sentinel-forgot-password-requested", goToReset);
  }, [router]);

  const notice = flash && FLASH[flash];

  return (
    <AuthShell
      title="Welcome back"
      subtitle="Sign in to send invoices and track payments."
      notice={notice && <Notice tone={notice.tone}>{notice.text}</Notice>}
      footer={
        <>
          New to Ledgerline?{" "}
          <Link href="/register" className="font-medium text-brand hover:underline">
            Create a free account
          </Link>
        </>
      }
    >
      <div ref={wrapperRef}>
        {status === "unauthenticated" ? (
          <SentinelAuthLoginFlow
            onSuccess={() => {
              sync();
              router.replace("/dashboard");
            }}
          />
        ) : (
          <FormSkeleton />
        )}
      </div>
    </AuthShell>
  );
}
