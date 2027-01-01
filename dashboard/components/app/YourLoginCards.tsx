"use client";

import { useState } from "react";
import { PasswordCard } from "@/components/app/PasswordCard";
import { SessionsCard } from "@/components/app/SessionsCard";
import { TwoFactorCard } from "@/components/app/TwoFactorCard";

/** Settings → the customer's own dashboard login. */
export function YourLoginCards() {
  // A new password ends the other sessions, so that list is loaded again.
  const [passwordChanges, setPasswordChanges] = useState(0);
  return (
    <>
      <PasswordCard onChanged={() => setPasswordChanges((n) => n + 1)} />
      <TwoFactorCard />
      <SessionsCard key={passwordChanges} />
    </>
  );
}
