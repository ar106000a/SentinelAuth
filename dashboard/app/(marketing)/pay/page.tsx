import type { Metadata } from "next";
import { PayCheckout } from "@/components/marketing/PayCheckout";
import { getPricingStatus } from "@/lib/beta";

export const metadata: Metadata = {
  title: "Payment · SentinelAuth",
  robots: { index: false },
};

// Paddle's "default payment link": its emails point here.
export const dynamic = "force-dynamic";

export default async function PayPage() {
  const { checkout } = await getPricingStatus();
  return (
    <div className="mx-auto max-w-xl px-6 py-24 text-center">
      <h1 className="text-display-xl">Payment</h1>
      {checkout ? (
        <PayCheckout checkout={checkout} />
      ) : (
        <p className="text-body mt-4">
          Online payments aren&apos;t available yet.
        </p>
      )}
    </div>
  );
}
