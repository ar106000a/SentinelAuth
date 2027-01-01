"use client";

import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { buttonVariants } from "@/components/ui/Button";
import { ResetPasswordFlow } from "@/components/auth/ResetPasswordFlow";
import { PlainTitle } from "@/components/shell/PlainPage";

export function ResetPasswordPageContent() {
  const searchParams = useSearchParams();
  const email = searchParams.get("email");

  if (!email) {
    return (
      <>
        <PlainTitle title="Missing email">
          Start from the password reset request so we know which account this is
          for.
        </PlainTitle>
        <Link
          href="/forgot-password"
          className={buttonVariants({ variant: "secondary" })}
        >
          Request a reset code
        </Link>
      </>
    );
  }
  return <ResetPasswordFlow email={email} />;
}
