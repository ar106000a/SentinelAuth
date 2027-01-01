import type { Metadata } from "next";
import { ApiKeysManager } from "@/components/app/ApiKeysManager";
import { PageHeader } from "@/components/ui/PageHeader";

export const metadata: Metadata = { title: "API keys · SentinelAuth" };

export default function ApiKeysPage() {
  return (
    <div className="space-y-5">
      <PageHeader
        title="API keys"
        description="Connect your app, and replace a key that leaked."
      />
      <ApiKeysManager />
    </div>
  );
}
