"use client";

import { SentinelAuthProvider } from "@sentinelauth/react";
import { SessionProvider } from "./lib/session";

// The SentinelAuth SDK runs in the browser, so the tenant API key it sends
// is visible to users by design. Set both values per environment.
const API_URL =
  process.env.NEXT_PUBLIC_SENTINEL_API_URL ?? "http://api.sentinel.test:3000";
const API_KEY =
  process.env.NEXT_PUBLIC_SENTINEL_API_KEY ??
  "62ed228e65ece092073fc6d8d8d5bed6569993a2cdd262136023b87574180d60";

export function Providers({ children }: { children: React.ReactNode }) {
  return (
    <SentinelAuthProvider apiUrl={API_URL} apiKey={API_KEY}>
      <SessionProvider>{children}</SessionProvider>
    </SentinelAuthProvider>
  );
}
