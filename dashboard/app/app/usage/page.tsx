import type { Metadata } from "next";
import { UsageAndPlan } from "@/components/app/UsageAndPlan";
import { PageHeader } from "@/components/ui/PageHeader";

export const metadata: Metadata = { title: "Usage and plan · SentinelAuth" };

export default function UsagePage() {
  return (
    <div className="space-y-5">
      <PageHeader title="Usage and plan" />
      <UsageAndPlan />
    </div>
  );
}
