"use client";
import { SentinelAuthLogoutButton } from "@sentinelauth/react";

// Loads the next page afresh, so that nothing of the signed-in pages is left.
const leave = () => window.location.assign("/login");

export function SignOut() {
  return (
    <SentinelAuthLogoutButton
      label="Sign out"
      onSuccess={leave}
      onError={leave}
    />
  );
}
