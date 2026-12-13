"use client";

import Link from "next/link";
import { useAuth } from "@sentinelauth/react";

/** Header links that reflect the restored SentinelAuth session. */
export function NavAuthLinks() {
  const { status } = useAuth();
  if (status === "authenticated") {
    return (
      <Link
        href="/dashboard"
        className="rounded-lg bg-foreground px-4 py-2 font-medium text-white hover:bg-stone-800"
      >
        Open dashboard
      </Link>
    );
  }
  return (
    <>
      <Link href="/login" className="font-medium hover:text-brand">
        Sign in
      </Link>
      <Link
        href="/register"
        className="rounded-lg bg-brand px-4 py-2 font-medium text-white hover:bg-brand-strong"
      >
        Start free
      </Link>
    </>
  );
}
