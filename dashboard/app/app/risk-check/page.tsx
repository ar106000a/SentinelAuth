import type { Metadata } from "next";
import { RiskCheckView } from "@/components/app/RiskCheckView";

export const metadata: Metadata = { title: "Risk check · SentinelAuth" };

export default function RiskCheckPage() {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-display-xl">Risk check</h1>
        <p className="text-caption mt-1 max-w-xl">
          For apps that keep their own login: your server asks how risky a
          sign-in looks. It only reports; your app decides what to do. Beta.
        </p>
      </div>
      <RiskCheckView />
    </div>
  );
}
