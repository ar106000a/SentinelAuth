"use client";
import { SentinelAuthRegisterFlow } from "@sentinelauth/react";
import Link from "next/link";
import { useRouter } from "next/navigation";

export default function SignupPage() {
  const router = useRouter();
  return (
    <main style={{ width: "100%", maxWidth: 400, margin: "4rem auto" }}>
      <h1>Create an account</h1>
      <SentinelAuthRegisterFlow onSuccess={() => router.push("/login")} />
      <p>
        Already have an account? <Link href="/login">Sign in</Link>
      </p>
    </main>
  );
}
