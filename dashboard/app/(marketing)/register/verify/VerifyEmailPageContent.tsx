"use client";

import { useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { Card } from "@/components/ui/Card";
import { buttonVariants } from "@/components/ui/Button";
import { VerifyEmailFlow } from "@/components/auth/VerifyEmailFlow";
import { registerTenant } from "@/lib/api";
import { getPendingSignup, setPendingSignup } from "@/lib/pending-signup";

export function VerifyEmailPageContent() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const email = searchParams.get("email");
  // Read once; the copy in memory is cleared on leaving the page.
  const [typed] = useState(() => (email ? getPendingSignup(email) : null));
  useEffect(() => () => setPendingSignup(null), []);

  return (
    <main className="flex min-h-[calc(100vh-4rem)] items-center justify-center bg-[var(--color-base)] px-6 py-12">
      <Card className="w-full max-w-sm p-8 space-y-6">
        {email ? (
          <>
            <h1 className="text-display-lg">Verify your email</h1>
            <VerifyEmailFlow
              email={email}
              password={typed?.password}
              name={typed?.name}
              resend={
                typed
                  ? async () =>
                      (await registerTenant(typed.name, email, typed.password))
                        .message
                  : undefined
              }
              doneLabel="Continue to sign in"
              onDone={() => router.push("/login")}
            >
              <p className="text-body text-[var(--color-text-secondary)]">
                We sent a 6-digit code to{" "}
                <span className="text-[var(--color-text-primary)] break-words">
                  {email}
                </span>
                .
              </p>
            </VerifyEmailFlow>
          </>
        ) : (
          <div className="space-y-4 text-center">
            <h1 className="text-display-lg">Missing email</h1>
            <p className="text-body text-[var(--color-text-secondary)]">
              Start from the registration form so we know which account to
              verify.
            </p>
            <Link
              href="/register"
              className={buttonVariants({ variant: "secondary", size: "md" })}
            >
              Back to registration
            </Link>
          </div>
        )}
      </Card>
    </main>
  );
}
