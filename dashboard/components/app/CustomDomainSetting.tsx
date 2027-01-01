"use client";

import { useState } from "react";
import Link from "next/link";
import { Button, buttonVariants } from "@/components/ui/Button";
import { Dialog } from "@/components/ui/Dialog";
import { Input } from "@/components/ui/Input";
import { SettingRow } from "@/components/ui/SettingRow";
import { PlanBadge } from "@/components/app/PlanBadge";
import {
  DnsRecords,
  DomainChecks,
  DomainStatusBadge,
} from "@/components/app/DomainParts";
import {
  ApiError,
  deleteCustomDomain,
  fetchDomainState,
  setCustomDomain,
  verifyCustomDomain,
  type DomainCheckResult,
  type DomainState,
  type PlanSummary,
} from "@/lib/api";
import { useToast } from "@/lib/toast";

export function ProBadge({ plan }: { plan: PlanSummary }) {
  if (plan.id !== "free") return null;
  return (
    <PlanBadge>
      {plan.phase === "live" ? "Pro" : "Pro, free in the beta"}
    </PlanBadge>
  );
}

/** Settings → Custom domain. Saved by its own buttons, not with the form. */
export function CustomDomainSetting({
  plan,
  state,
  onState,
  usesCookies,
}: {
  plan: PlanSummary;
  state: DomainState;
  onState: (state: DomainState) => void;
  /** Cookie sessions need the domain, so it can't be removed under them. */
  usesCookies: boolean;
}) {
  const { toast } = useToast();
  const [typed, setTyped] = useState(state.domain ?? "");
  const [checks, setChecks] = useState<DomainCheckResult[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);

  const { domain, status, instructions } = state;
  // The API refuses these on Free, except for apps that already use them.
  const needsPro =
    plan.id === "free" && plan.phase === "live" && domain === null;

  const run = async (action: () => Promise<void>, failed: string) => {
    setError(null);
    setBusy(true);
    try {
      await action();
      try {
        const next = await fetchDomainState();
        onState(next);
        setTyped(next.domain ?? "");
      } catch {
        // The change itself went through; the page shows it on the next load.
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : failed);
    } finally {
      setBusy(false);
    }
  };

  const save = () =>
    run(async () => {
      const res = await setCustomDomain(typed.trim().toLowerCase());
      onState({ ...state, ...res });
      setChecks(null);
      toast({ variant: "success", title: "Custom domain updated" });
    }, "Could not save domain.");

  const verify = () =>
    run(async () => {
      const res = await verifyCustomDomain();
      onState({ ...state, status: res.status });
      setChecks(res.checks);
    }, "Verification failed.");

  const remove = () =>
    run(async () => {
      await deleteCustomDomain();
      setChecks(null);
      toast({ variant: "success", title: "Custom domain removed" });
    }, "Could not remove domain.").then(() => setConfirming(false));

  return (
    <SettingRow
      id="custom-domain"
      title="Custom domain"
      badge={<ProBadge plan={plan} />}
      description="Run sign-in on your own address, such as auth.yourapp.com. It also unlocks cookie sessions."
    >
      <div className="space-y-4">
        {needsPro ? (
          <Link
            href="/app/usage"
            className={buttonVariants({ variant: "secondary" })}
          >
            Upgrade to Pro to add a domain
          </Link>
        ) : (
          <div className="space-y-3">
            <div className="flex gap-2">
              <div className="min-w-0 flex-1">
                <Input
                  aria-label="Hostname"
                  placeholder="auth.acme.com"
                  value={typed}
                  onChange={(e) => setTyped(e.target.value)}
                  disabled={busy}
                  autoComplete="off"
                  autoCapitalize="none"
                  spellCheck={false}
                />
              </div>
              <Button
                variant="secondary"
                onClick={() => void save()}
                disabled={
                  busy ||
                  !typed.trim() ||
                  typed.trim().toLowerCase() === (domain ?? "")
                }
              >
                {domain ? "Update" : "Set domain"}
              </Button>
            </div>
            {domain && (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <DomainStatusBadge status={status} />
                <div className="flex gap-2">
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => void verify()}
                    disabled={busy}
                  >
                    Re-verify
                  </Button>
                  <Button
                    variant="danger"
                    size="sm"
                    onClick={() => setConfirming(true)}
                    disabled={busy || usesCookies}
                    title={
                      usesCookies
                        ? "Switch the token transport back to body first"
                        : undefined
                    }
                  >
                    Remove
                  </Button>
                </div>
              </div>
            )}
          </div>
        )}

        {status === "active" && domain && (
          <p className="text-caption">
            Remove the domain only after users have migrated back to body —
            removing an active domain can sign out users who have not migrated
            yet.
          </p>
        )}

        {error && (
          <p role="alert" className="text-caption text-[var(--color-danger)]">
            {error}
          </p>
        )}

        {checks && <DomainChecks checks={checks} />}

        {instructions && status !== "active" && (
          <div className="border-t border-[var(--color-border)] pt-4">
            <p className="text-caption mb-4">
              Add these two records where you manage your domain&apos;s DNS,
              then press Re-verify.
            </p>
            <DnsRecords {...instructions} />
          </div>
        )}
      </div>

      <Dialog
        open={confirming}
        onOpenChange={setConfirming}
        title="Remove custom domain?"
        description="Remove the domain only after users have migrated back to body. Removing an active domain can sign out users who are still on cookie transport."
      >
        <div className="flex justify-end gap-2">
          <Button
            variant="ghost"
            onClick={() => setConfirming(false)}
            disabled={busy}
          >
            Cancel
          </Button>
          <Button
            variant="danger"
            onClick={() => void remove()}
            disabled={busy}
          >
            {busy ? "Removing…" : "Remove domain"}
          </Button>
        </div>
      </Dialog>
    </SettingRow>
  );
}
