"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Input } from "@/components/ui/Input";
import {
  DnsRecords,
  DomainChecks,
  DomainStatusBadge,
} from "@/components/app/DomainParts";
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
    <div className="space-y-5">
      <Card className="space-y-4 p-5">
        <form onSubmit={handleSaveDomain} className="space-y-4">
          <Input
            label="Custom domain"
            placeholder="auth.acme.com"
            value={domainInput}
            onChange={(e) => setDomainInput(e.target.value)}
            disabled={saving || verifying}
            autoCapitalize="none"
            spellCheck={false}
            required
          />
          <div className="flex items-center justify-between gap-3">
            <Button
              type="submit"
              variant={instructions ? "secondary" : "primary"}
              disabled={saving || verifying || !domainInput.trim()}
            >
              {saving
                ? "Saving…"
                : savedDomain
                  ? "Update domain"
                  : "Save domain"}
            </Button>
            {savedDomain && <DomainStatusBadge status={status} />}
          </div>
        </form>

        {error && (
          <p role="alert" className="text-caption text-[var(--color-danger)]">
            {error}
          </p>
        )}
      </Card>

      {instructions && (
        <Card className="space-y-4 p-5">
          <div>
            <h2 className="text-heading">DNS records to add</h2>
            <p className="text-caption mt-0.5">
              Add both where you manage your domain&apos;s DNS, then press
              Verify.
            </p>
          </div>
          <DnsRecords {...instructions} />
          {checks && <DomainChecks checks={checks} />}
          <Button
            variant={status === "active" ? "secondary" : "primary"}
            onClick={() => void handleVerify()}
            disabled={verifying || saving}
          >
            {verifying ? "Verifying…" : "Verify"}
          </Button>
        </Card>
      )}

      {status === "active" ? (
        <Button className="w-full" onClick={() => router.push("/app")}>
          Continue to dashboard
        </Button>
      ) : (
        <Button variant="ghost" className="w-full" onClick={handleSkip}>
          Skip for now
        </Button>
      )}
    </div>
  );
}
