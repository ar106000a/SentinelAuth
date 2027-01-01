import type { Metadata } from "next";
import type { ReactNode } from "react";

// The page is a Client Component, which can't set these itself.
export const metadata: Metadata = {
  title: "Create your account · SentinelAuth",
  description:
    "Start free: add sign-in with a risk check on every login to your app.",
};

export default function RegisterLayout({ children }: { children: ReactNode }) {
  return children;
}
