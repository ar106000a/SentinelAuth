"use client";

import { useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { buttonVariants } from "@/components/ui/Button";
import { VerifyEmailFlow } from "@/components/auth/VerifyEmailFlow";
import { PlainTitle } from "@/components/shell/PlainPage";
import { registerTenant } from "@/lib/api";
import { getPendingSignup, setPendingSignup } from "@/lib/pending-signup";

export function VerifyEmailPageContent() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const email = searchParams.get("email");
  // Read once; the copy in memory is cleared on leaving the page.
  const [typed] = useState(() => (email ? getPendingSignup(email) : null));
  useEffect(() => () => setPendingSignup(null), []);

  if (!email) {
    return (
      <>
        <PlainTitle title="Missing email">
          Start from the registration form so we know which account to verify.
        </PlainTitle>
        <Link
          href="/register"
          className={buttonVariants({ variant: "secondary" })}
        >
          Back to registration
        </Link>
      </>
    );
  }
  return (
    <VerifyEmailFlow
      email={email}
      password={typed?.password}
      name={typed?.name}
      resend={
        typed
          ? async () =>
              (await registerTenant(typed.name, email, typed.password)).message
          : undefined
      }
      doneLabel="Continue to sign in"
      onDone={() => router.push("/login")}
    >
      We sent a 6-digit code to{" "}
      <span className="break-words text-[var(--color-text-primary)]">
        {email}
      </span>
      .
    </VerifyEmailFlow>
  );
}
