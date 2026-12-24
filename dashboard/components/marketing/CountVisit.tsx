"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { API_URL } from "@/lib/env";

/**
 * Tells our own API that a page was opened, for the owner page's totals.
 * No cookies, and only the path: never what comes after the "?".
 */
export function CountVisit() {
  const page = usePathname();
  useEffect(() => {
    fetch(`${API_URL}/visits`, {
      method: "POST",
      mode: "no-cors",
      credentials: "omit",
      keepalive: true,
      body: JSON.stringify({ page }),
    }).catch(() => {});
  }, [page]);
  return null;
}
