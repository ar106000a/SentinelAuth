import type { Metadata } from "next";
import { UsageAndPlan } from "@/components/app/UsageAndPlan";

export const metadata: Metadata = { title: "Usage and plan · SentinelAuth" };

export default function UsagePage() {
  return (
    <div className="max-w-2xl space-y-6">
      <h1 className="text-display-xl">Usage and plan</h1>
      <UsageAndPlan />
    </div>
  );
}
