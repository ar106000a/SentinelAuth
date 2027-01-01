import type { Metadata } from "next";
import { AuditLogTable } from "@/components/app/AuditLogTable";
import { PageHeader } from "@/components/ui/PageHeader";
import { filtersFromLink } from "@/lib/audit-log-filters";

export const metadata: Metadata = { title: "Audit logs · SentinelAuth" };

export default async function AuditLogsPage({
  searchParams,
}: PageProps<"/app/audit-logs">) {
  const initial = filtersFromLink(await searchParams);
  return (
    <div className="space-y-5">
      <PageHeader
        title="Audit logs"
        description="Every sign-in, code and change, with the risk score it got."
      />
      {/* A new link, also from this page, starts from its own filters. */}
      <AuditLogTable key={JSON.stringify(initial)} initial={initial} />
    </div>
  );
}
