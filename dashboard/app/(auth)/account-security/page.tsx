import type { Metadata } from "next";
import { SecurityLink } from "@/components/two-factor/SecurityLink";

// Opened from links in our emails, by users of our customers' apps as well.
export const metadata: Metadata = {
  title: "Account security · SentinelAuth",
  robots: { index: false },
  referrer: "no-referrer",
};

export default function AccountSecurityPage() {
  return <SecurityLink />;
}
