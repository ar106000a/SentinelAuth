import type { Metadata } from "next";
import type { ReactNode } from "react";

// The page is a Client Component, which can't set these itself.
export const metadata: Metadata = {
  title: "Sign in · SentinelAuth",
  description: "Sign in to your SentinelAuth dashboard.",
};

export default function LoginLayout({ children }: { children: ReactNode }) {
  return children;
}
