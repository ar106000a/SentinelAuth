"use client";

import { SentinelAuthProvider } from "@sentinelauth/react";

export function Providers({ children }: { children: React.ReactNode }) {
  return (
    <SentinelAuthProvider
      apiUrl="http://localhost:3000"
      apiKey="62ed228e65ece092073fc6d8d8d5bed6569993a2cdd262136023b87574180d60"
    >
      {children}
    </SentinelAuthProvider>
  );
}
