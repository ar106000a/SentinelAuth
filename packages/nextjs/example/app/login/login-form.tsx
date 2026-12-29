"use client";
import { SentinelAuthLoginFlow } from "@sentinelauth/react";
import { useRouter } from "next/navigation";

// Loads the page afresh: Next.js may have fetched it before the sign-in.
const enter = () => window.location.assign("/dashboard");

export function LoginForm() {
  const router = useRouter();
  return (
    <SentinelAuthLoginFlow
      onSuccess={enter}
      onForgotPassword={() => router.push("/forgot-password")}
    />
  );
}
