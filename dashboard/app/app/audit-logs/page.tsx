import type { Metadata } from "next";
import { AuditLogTable } from "@/components/app/AuditLogTable";

export const metadata: Metadata = { title: "Audit logs · SentinelAuth" };

export default function AuditLogsPage() {
  return (
    <div className="space-y-6">
      <h1 className="text-display-xl">Audit logs</h1>
      <AuditLogTable />
    </div>
  );
}
