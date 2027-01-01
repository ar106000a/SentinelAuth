"use client";

import { CheckCircle2, XCircle } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { CopyableField } from "@/components/ui/SecretReveal";
import type {
  DomainCheckResult,
  DomainInstructions,
  DomainStatus,
} from "@/lib/api";

/** Shared by Settings and the step after sign-up. */

const STATUS: Record<
  DomainStatus,
  [label: string, tone: "neutral" | "success" | "warning" | "danger"]
> = {
  none: ["Not configured", "neutral"],
  pending: ["Pending DNS", "warning"],
  verified: ["DNS verified", "warning"],
  active: ["Active", "success"],
  degraded: ["Degraded", "danger"],
};

export function DomainStatusBadge({ status }: { status: DomainStatus }) {
  const [label, tone] = STATUS[status];
  return <Badge variant={tone}>{label}</Badge>;
}

export function DnsRecords({ cname, txt }: DomainInstructions) {
  return (
    <div className="space-y-5">
      {(
        [
          ["CNAME", cname],
          ["TXT", txt],
        ] as const
      ).map(([type, record]) => (
        <div key={type} className="space-y-3">
          <p className="text-body font-medium">{type} record</p>
          <CopyableField label="Host" value={record.host} />
          <CopyableField label="Value" value={record.value} />
        </div>
      ))}
    </div>
  );
}

const CHECKS = { cname: "CNAME", txt: "TXT", probe: "Probe" };

export function DomainChecks({ checks }: { checks: DomainCheckResult[] }) {
  return (
    <ul className="space-y-2" aria-label="Domain checks">
      {checks.map((c) => (
        <li key={c.name} className="text-caption flex items-start gap-2">
          {c.ok ? (
            <CheckCircle2
              className="mt-0.5 h-4 w-4 shrink-0 text-[var(--color-success)]"
              aria-label="Passed"
            />
          ) : (
            <XCircle
              className="mt-0.5 h-4 w-4 shrink-0 text-[var(--color-danger)]"
              aria-label="Failed"
            />
          )}
          <span>
            <strong className="font-medium text-[var(--color-text-primary)]">
              {CHECKS[c.name]}:
            </strong>{" "}
            {c.message}
          </span>
        </li>
      ))}
    </ul>
  );
}
