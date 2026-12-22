"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, XCircle, Globe } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import {
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
} from "@/components/ui/Table";
import {
  fetchDomainState,
  setCustomDomain,
  verifyCustomDomain,
  ApiError,
  type DomainCheckResult,
  type DomainInstructions,
  type DomainStatus,
} from "@/lib/api";
import { useToast } from "@/lib/toast";

const STATUS_LABELS: Record<DomainStatus, string> = {
  none: "Not configured",
  pending: "Pending DNS",
  verified: "DNS verified",
  active: "Active",
  degraded: "Degraded",
};

export function DomainStatusBadge({ status }: { status: DomainStatus }) {
  const tone =
    status === "active"
      ? "border-[var(--color-success)]/40 bg-[var(--color-success)]/10 text-[var(--color-success)]"
      : status === "verified" || status === "pending"
        ? "border-[var(--color-warning)]/40 bg-[var(--color-warning)]/10 text-[var(--color-warning)]"
        : status === "degraded"
          ? "border-[var(--color-danger)]/40 bg-[var(--color-danger)]/10 text-[var(--color-danger)]"
          : "border-[var(--color-border-subtle)] bg-[var(--color-surface-elevated)] text-[var(--color-text-secondary)]";

  return (
    <span
      className={`inline-flex shrink-0 items-center whitespace-nowrap rounded-[var(--radius-full)] border px-2.5 py-0.5 text-xs font-medium ${tone}`}
    >
      {STATUS_LABELS[status]}
    </span>
  );
}

export function DomainOnboarding({ tenantId }: { tenantId: string }) {
  const router = useRouter();
  const { toast } = useToast();
  const [domainInput, setDomainInput] = useState("");
  const [savedDomain, setSavedDomain] = useState<string | null>(null);
  const [status, setStatus] = useState<DomainStatus>("none");
  const [instructions, setInstructions] = useState<DomainInstructions | null>(
    null
  );
  const [checks, setChecks] = useState<DomainCheckResult[] | null>(null);
  const [saving, setSaving] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void fetchDomainState()
      .then((state) => {
        if (state.domain) {
          setDomainInput(state.domain);
          setSavedDomain(state.domain);
        }
        setStatus(state.status);
        setInstructions(state.instructions);
      })
      .catch(() => {
        // Ignore initial load error; user can still submit or skip
      });
  }, []);

  const handleSaveDomain = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSaving(true);
    try {
      const res = await setCustomDomain(domainInput.trim().toLowerCase());
      setSavedDomain(res.domain);
      setStatus(res.status);
      setInstructions(res.instructions);
      setChecks(null);
      toast({ variant: "success", title: "Domain saved" });
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "Could not save custom domain. Try again."
      );
    } finally {
      setSaving(false);
    }
  };

  const handleVerify = async () => {
    setError(null);
    setVerifying(true);
    try {
      const res = await verifyCustomDomain();
      setStatus(res.status);
      setChecks(res.checks);
      if (res.status === "active") {
        toast({ variant: "success", title: "Domain is active" });
      }
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "Verification failed. Check your DNS records and try again."
      );
    } finally {
      setVerifying(false);
    }
  };

  const handleSkip = () => {
    if (typeof window !== "undefined") {
      window.localStorage.setItem(
        `sentinel_onboarding_domain_skipped:${tenantId}`,
        "1"
      );
    }
    router.push("/app");
  };

  return (
    <div className="space-y-6">
      <Card className="space-y-4 p-6">
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <Globe className="h-5 w-5 text-[var(--color-text-secondary)]" />
            <h2 className="text-body font-medium text-[var(--color-text-primary)]">
              Custom auth domain (optional)
            </h2>
          </div>
          <DomainStatusBadge status={status} />
        </div>

        <p className="text-caption text-[var(--color-text-secondary)]">
          Configure a subdomain such as <code>auth.acme.com</code> if you want
          to deliver refresh tokens in first-party HttpOnly cookies. You can
          skip this now and stay in body/storage mode.
        </p>

        <form
          onSubmit={handleSaveDomain}
          className="flex flex-wrap items-end gap-3"
        >
          <div className="min-w-0 basis-full sm:flex-1 sm:basis-0">
            <Input
              label="Custom domain"
              placeholder="auth.acme.com"
              value={domainInput}
              onChange={(e) => setDomainInput(e.target.value)}
              disabled={saving || verifying}
              required
            />
          </div>
          <Button
            type="submit"
            variant="secondary"
            disabled={saving || verifying || !domainInput.trim()}
          >
            {saving ? "Saving…" : savedDomain ? "Update domain" : "Save domain"}
          </Button>
        </form>

        {error && (
          <p role="alert" className="text-caption text-[var(--color-danger)]">
            {error}
          </p>
        )}
      </Card>

      {instructions && (
        <Card className="space-y-4 p-6">
          <p className="text-body font-medium text-[var(--color-text-primary)]">
            DNS records to add
          </p>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Type</TableHead>
                <TableHead>Host</TableHead>
                <TableHead>Value</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              <TableRow>
                <TableCell className="font-mono text-xs">CNAME</TableCell>
                <TableCell className="font-mono text-xs break-all">
                  {instructions.cname.host}
                </TableCell>
                <TableCell className="font-mono text-xs break-all">
                  {instructions.cname.value}
                </TableCell>
              </TableRow>
              <TableRow>
                <TableCell className="font-mono text-xs">TXT</TableCell>
                <TableCell className="font-mono text-xs break-all">
                  {instructions.txt.host}
                </TableCell>
                <TableCell className="font-mono text-xs break-all">
                  {instructions.txt.value}
                </TableCell>
              </TableRow>
            </TableBody>
          </Table>

          <div className="flex items-center gap-3">
            <Button
              type="button"
              variant="primary"
              onClick={handleVerify}
              disabled={verifying || saving}
            >
              {verifying ? "Verifying…" : "Verify"}
            </Button>
            {status === "active" && (
              <Button
                type="button"
                variant="secondary"
                onClick={() => router.push("/app")}
              >
                Continue to dashboard
              </Button>
            )}
          </div>

          {checks && (
            <ul className="space-y-2 pt-2">
              {checks.map((c) => (
                <li
                  key={c.name}
                  className="flex items-start gap-2 text-caption text-[var(--color-text-secondary)]"
                >
                  {c.ok ? (
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[var(--color-success)]" />
                  ) : (
                    <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-[var(--color-danger)]" />
                  )}
                  <span>
                    <strong className="uppercase text-[var(--color-text-primary)]">
                      {c.name}:
                    </strong>{" "}
                    {c.message}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}

      <div className="flex justify-end">
        <Button type="button" variant="ghost" onClick={handleSkip}>
          Skip for now
        </Button>
      </div>
    </div>
  );
}
