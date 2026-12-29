"use client";
import { SentinelAuthPasswordResetFlow } from "@sentinelauth/react";
import Link from "next/link";
import { useRouter } from "next/navigation";

export default function ForgotPasswordPage() {
  const router = useRouter();
  return (
    <main style={{ width: "100%", maxWidth: 400, margin: "4rem auto" }}>
      <h1>Reset your password</h1>
      <SentinelAuthPasswordResetFlow onSuccess={() => router.push("/login")} />
      <p>
        <Link href="/login">Back to sign in</Link>
      </p>
    </main>
  );
}
