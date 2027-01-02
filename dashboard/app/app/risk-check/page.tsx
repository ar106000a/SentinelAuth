import type { Metadata } from "next";
import Link from "next/link";
import { RiskCheckView } from "@/components/app/RiskCheckView";
import { buttonVariants } from "@/components/ui/Button";
import { PageHeader } from "@/components/ui/PageHeader";
import { DOCS_URL } from "@/lib/env";

export const metadata: Metadata = { title: "Risk check · SentinelAuth" };

export default function RiskCheckPage() {
  return (
    <div className="space-y-5">
      <PageHeader
        title="Risk check"
        description="For apps that keep their own login: your server asks how risky a sign-in looks. It only reports; your app decides what to do. Beta."
        actions={
          <Link
            href={`${DOCS_URL}/guides/risk-check/`}
            className={buttonVariants({ variant: "secondary" })}
          >
            Read the guide
          </Link>
        }
      />
      <RiskCheckView />
    </div>
  );
}
