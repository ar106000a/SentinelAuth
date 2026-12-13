"use client";

import { SentinelAuthRegisterFlow } from "@sentinelauth/react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AuthShell } from "../components/AuthShell";

export default function RegisterPage() {
  const router = useRouter();
  return (
    <AuthShell
      title="Start invoicing in minutes"
      subtitle="Free for your first 5 clients. No card required."
      footer={
        <>
          Already have an account?{" "}
          <Link
            href="/login"
            className="font-medium text-brand hover:underline"
          >
            Sign in
          </Link>
        </>
      }
    >
      {/* Registration and the emailed one-time code are both handled by
          this single SentinelAuth component. */}
      <SentinelAuthRegisterFlow
        onSuccess={() => router.push("/login?flash=registered")}
      />
    </AuthShell>
  );
}
