"use client";

import { useEffect, useState } from "react";

/** Reads a one-off `?flash=` value set by a redirect, then cleans the URL. */
export function useFlash(): string | null {
  const [flash, setFlash] = useState<string | null>(null);
  useEffect(() => {
    const url = new URL(window.location.href);
    const value = url.searchParams.get("flash");
    if (!value) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reading the URL once on mount
    setFlash(value);
    url.searchParams.delete("flash");
    window.history.replaceState(null, "", url.pathname + url.search + url.hash);
  }, []);
  return flash;
}
