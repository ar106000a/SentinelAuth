"use client";

import { useEffect, useState } from "react";
import type { CheckoutConfig } from "@/lib/api";
import { loadPaddle } from "@/lib/paddle";

/** Paddle opens the transaction named in ?_ptxn=… once its script loads. */
export function PayCheckout({ checkout }: { checkout: CheckoutConfig }) {
  const [state, setState] = useState<"open" | "paid" | "failed">("open");

  useEffect(() => {
    loadPaddle(checkout, () => setState("paid")).catch(() =>
      setState("failed")
    );
  }, [checkout]);

  return (
    <p role="status" className="text-body mt-4">
      {state === "paid"
        ? "Thank you. Your payment went through; you can close this page."
        : state === "failed"
          ? "The payment form couldn't load. Check your connection or ad blocker, then reload."
          : "The payment form opens here when you follow a payment link from an email."}
    </p>
  );
}
