import type { Metadata } from "next";
import { WebhooksView } from "@/components/app/WebhooksView";

export const metadata: Metadata = { title: "Webhooks · SentinelAuth" };

export default function WebhooksPage() {
  return <WebhooksView />;
}
