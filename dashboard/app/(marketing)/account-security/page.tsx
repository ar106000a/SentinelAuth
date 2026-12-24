import type { Metadata } from "next";
import { Card } from "@/components/ui/Card";
import { SecurityLink } from "@/components/two-factor/SecurityLink";

// Opened from links in our emails, by users of our customers' apps as well.
export const metadata: Metadata = {
  title: "Account security · SentinelAuth",
  robots: { index: false },
  referrer: "no-referrer",
};

export default function AccountSecurityPage() {
  return (
    <main className="flex min-h-screen items-center justify-center bg-[var(--color-base)] px-6">
      <Card className="w-full max-w-sm space-y-5 p-8">
        <SecurityLink />
      </Card>
    </main>
  );
}
