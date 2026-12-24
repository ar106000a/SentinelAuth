import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { OwnerPage } from "@/components/app/OwnerPage";
import { requireDashboardSession } from "@/lib/dashboard-session";

export const metadata: Metadata = { title: "Owner · SentinelAuth" };

/** For whoever runs this server (OWNER_EMAIL). The API checks it again. */
export default async function Page() {
  if (!(await requireDashboardSession()).isOwner) notFound();
  return <OwnerPage />;
}
