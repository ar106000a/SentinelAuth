"use client";

import { SentinelAuthPasswordResetFlow } from "@sentinelauth/react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AuthShell } from "../components/AuthShell";

export default function ForgotPasswordPage() {
  const router = useRouter();
  return (
    <AuthShell
      title="Reset your password"
      subtitle="We'll email you a one-time code to choose a new one."
      footer={
        <Link href="/login" className="font-medium text-brand hover:underline">
          ← Back to sign in
        </Link>
      }
    >
      <SentinelAuthPasswordResetFlow
        onSuccess={() => router.push("/login?flash=reset")}
      />
    </AuthShell>
  );
}
