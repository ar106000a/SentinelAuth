"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  CheckCircle2,
  XCircle,
  AlertTriangle,
  Plus,
  Trash2,
} from "lucide-react";
import { Skeleton } from "@/components/ui/Skeleton";
import { Card } from "@/components/ui/Card";
import { Button, buttonVariants } from "@/components/ui/Button";
import { Switch } from "@/components/ui/Switch";
import { Input } from "@/components/ui/Input";
import { Dialog } from "@/components/ui/Dialog";
import { RiskThresholdSlider } from "@/components/app/RiskThresholdSlider";
import { DomainStatusBadge } from "@/components/app/DomainOnboarding";
import {
  fetchTenantSettings,
  updateTenantSettings,
  fetchDomainState,
  setCustomDomain,
  verifyCustomDomain,
  deleteCustomDomain,
  ApiError,
  type DomainCheckResult,
  type DomainInstructions,
  type DomainState,
  type DomainStatus,
  type OriginWarning,
  type PlanSummary,
  type TenantSettingsDetail,
  type TokenTransportChoice,
} from "@/lib/api";
import { PlanBadge } from "@/components/app/PlanBadge";
import { useToast } from "@/lib/toast";

export interface SettingsFormProps {
  initialRiskThreshold: number;
  initialFailOpen: boolean;
  plan: PlanSummary;
}

export function SettingsForm({
  initialRiskThreshold,
  initialFailOpen,
  plan,
}: SettingsFormProps) {
  const { toast } = useToast();
  const [riskThreshold, setRiskThreshold] = useState(initialRiskThreshold);
  const [failOpen, setFailOpen] = useState(initialFailOpen);
  // What the server has, to compare the form with.
  const [saved, setSaved] = useState({
    riskThreshold: initialRiskThreshold,
    failOpen: initialFailOpen,
  });
  // Nothing can be edited until the current settings are here: saving before
  // that would replace the origins list with an empty one.
  const [loadState, setLoadState] = useState<"loading" | "error" | "ready">(
    "loading"
  );

  const [savedTransport, setSavedTransport] =
    useState<TokenTransportChoice>("body");
  const [tokenTransport, setTokenTransport] =
    useState<TokenTransportChoice>("body");
  const [effectiveMode, setEffectiveMode] =
    useState<TokenTransportChoice>("body");
  const [confirmTransportOpen, setConfirmTransportOpen] = useState(false);

  const [allowedOrigins, setAllowedOrigins] = useState<string[]>([]);
  const [savedOrigins, setSavedOrigins] = useState<string[]>([]);
  const [newOrigin, setNewOrigin] = useState("");
  const [originError, setOriginError] = useState<string | null>(null);
  const [originWarnings, setOriginWarnings] = useState<OriginWarning[]>([]);

  const [domainInput, setDomainInput] = useState("");
  const [customDomainState, setCustomDomainState] = useState<string | null>(
    null
  );
  const [domainStatus, setDomainStatus] = useState<DomainStatus>("none");
  const [domainInstructions, setDomainInstructions] =
    useState<DomainInstructions | null>(null);
  const [domainChecks, setDomainChecks] = useState<DomainCheckResult[] | null>(
    null
  );
  const [domainError, setDomainError] = useState<string | null>(null);
  const [domainBusy, setDomainBusy] = useState(false);
  const [confirmRemoveDomainOpen, setConfirmRemoveDomainOpen] = useState(false);

  const [saving, setSaving] = useState(false);

  const applySettings = useCallback((s: TenantSettingsDetail) => {
    setRiskThreshold(s.riskThreshold);
    setFailOpen(s.failOpen);
    setSaved({ riskThreshold: s.riskThreshold, failOpen: s.failOpen });
    setSavedTransport(s.tokenTransport);
    setTokenTransport(s.tokenTransport);
    setEffectiveMode(s.effectiveMode);
    setAllowedOrigins(s.allowedOrigins);
    setSavedOrigins(s.allowedOrigins);
    setOriginWarnings(s.originWarnings);
  }, []);

  const applyDomain = useCallback((d: DomainState) => {
    setCustomDomainState(d.domain);
    setDomainInput(d.domain ?? "");
    setDomainStatus(d.status);
    setDomainInstructions(d.instructions);
  }, []);

  const loadAll = useCallback(
    () =>
      Promise.all([fetchTenantSettings(), fetchDomainState()])
        .then(([s, d]) => {
          applySettings(s);
          applyDomain(d);
          setLoadState("ready");
        })
        .catch(() => setLoadState("error")),
    [applySettings, applyDomain]
  );

  /**
   * After a domain change. Leaves the rest of the form alone, so edits that
   * aren't saved yet are kept.
   */
  const refreshDomain = async () => {
    try {
      const d = await fetchDomainState();
      applyDomain(d);
      setEffectiveMode(d.effectiveMode);
    } catch {
      // The change itself went through; the page shows it on the next load.
    }
  };

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  // The browser looked for #custom-domain before the form was there.
  useEffect(() => {
    if (loadState === "ready" && window.location.hash === "#custom-domain") {
      document.getElementById("custom-domain")?.scrollIntoView();
    }
  }, [loadState]);

  const proBadge =
    plan.id !== "free" ? null : (
      <PlanBadge>
        {plan.phase === "live" ? "Pro" : "Pro, free in the beta"}
      </PlanBadge>
    );
  // The API refuses these on Free, except for apps that already use them.
  const domainNeedsPro =
    plan.id === "free" && plan.phase === "live" && !customDomainState;

  const originsChanged =
    JSON.stringify(allowedOrigins) !== JSON.stringify(savedOrigins);
  const transportChanged = tokenTransport !== savedTransport;
  const dirty =
    riskThreshold !== saved.riskThreshold ||
    failOpen !== saved.failOpen ||
    originsChanged ||
    transportChanged;

  const cookieAllowedByDomain =
    domainStatus === "active" || effectiveMode === "cookie";

  const performSave = async () => {
    setSaving(true);
    setOriginError(null);
    try {
      await updateTenantSettings({
        riskThreshold,
        failOpen,
        allowedOrigins,
        tokenTransport,
      });
      await loadAll();
      toast({ variant: "success", title: "Settings saved" });
    } catch (err) {
      const msg =
        err instanceof ApiError
          ? err.message
          : "Check your connection and try again.";
      if (err instanceof ApiError && err.code === "VALIDATION_ERROR") {
        setOriginError(msg);
      }
      toast({
        variant: "danger",
        title: "Couldn't save settings",
        description: msg,
      });
    } finally {
      setSaving(false);
      setConfirmTransportOpen(false);
    }
  };

  const handleSaveClick = () => {
    if (transportChanged) {
      setConfirmTransportOpen(true);
      return;
    }
    void performSave();
  };

  const discard = () => {
    setRiskThreshold(saved.riskThreshold);
    setFailOpen(saved.failOpen);
    setTokenTransport(savedTransport);
    setAllowedOrigins(savedOrigins);
    setOriginError(null);
  };

  const handleAddOrigin = () => {
    setOriginError(null);
    const trimmed = newOrigin.trim();
    if (!trimmed) return;
    if (allowedOrigins.includes(trimmed)) {
      setOriginError("Origin is already in the list.");
      return;
    }
    setAllowedOrigins([...allowedOrigins, trimmed]);
    setNewOrigin("");
  };

  const handleRemoveOrigin = (origin: string) => {
    setAllowedOrigins(allowedOrigins.filter((o) => o !== origin));
  };

  const handleSaveDomain = async () => {
    setDomainError(null);
    setDomainBusy(true);
    try {
      const res = await setCustomDomain(domainInput.trim().toLowerCase());
      setCustomDomainState(res.domain);
      setDomainStatus(res.status);
      setDomainInstructions(res.instructions);
      setDomainChecks(null);
      await refreshDomain();
      toast({ variant: "success", title: "Custom domain updated" });
    } catch (err) {
      setDomainError(
        err instanceof ApiError ? err.message : "Could not save domain."
      );
    } finally {
      setDomainBusy(false);
    }
  };

  const handleVerifyDomain = async () => {
    setDomainError(null);
    setDomainBusy(true);
    try {
      const res = await verifyCustomDomain();
      setDomainStatus(res.status);
      setDomainChecks(res.checks);
      await refreshDomain();
    } catch (err) {
      setDomainError(
        err instanceof ApiError ? err.message : "Verification failed."
      );
    } finally {
      setDomainBusy(false);
    }
  };

  const handleDeleteDomain = async () => {
    setDomainError(null);
    setDomainBusy(true);
    try {
      await deleteCustomDomain();
      setDomainChecks(null);
      await refreshDomain();
      toast({ variant: "success", title: "Custom domain removed" });
    } catch (err) {
      setDomainError(
        err instanceof ApiError ? err.message : "Could not remove domain."
      );
    } finally {
      setDomainBusy(false);
      setConfirmRemoveDomainOpen(false);
    }
  };

  if (loadState === "loading") {
    return (
      <div className="space-y-6" aria-busy="true">
        <Skeleton className="h-36 w-full" />
        <Skeleton className="h-28 w-full" />
        <Skeleton className="h-96 w-full" />
      </div>
    );
  }

  if (loadState === "error") {
    return (
      <Card className="space-y-3 p-6">
        <p className="text-body">Couldn&apos;t load your settings.</p>
        <Button
          variant="secondary"
          onClick={() => {
            setLoadState("loading");
            void loadAll();
          }}
        >
          Try again
        </Button>
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      <Card className="p-6">
        <RiskThresholdSlider
          value={riskThreshold}
          onChange={setRiskThreshold}
          disabled={saving}
        />
      </Card>

      <Card className="p-6">
        <div className="flex items-start justify-between gap-6">
          <div>
            <p className="text-body font-medium text-[var(--color-text-primary)]">
              Fail open on engine failure
            </p>
            <p className="text-caption mt-1 max-w-md">
              {failOpen
                ? "If the risk engine is unreachable, logins are allowed through unscored. Prioritizes availability over risk scoring."
                : "If the risk engine is unreachable, logins are blocked entirely. Prioritizes security over uptime."}
            </p>
          </div>
          <Switch
            checked={failOpen}
            onCheckedChange={setFailOpen}
            disabled={saving}
            label="Fail open on engine failure"
          />
        </div>
      </Card>

      {/* Token transport card */}
      <Card className="space-y-4 p-6">
        <div className="flex items-center justify-between gap-4">
          <div>
            <p className="text-body font-medium text-[var(--color-text-primary)]">
              Token transport
            </p>
            <p className="text-caption mt-1">
              Effective mode right now: <strong>{effectiveMode}</strong>
            </p>
          </div>
        </div>

        <div className="space-y-2.5">
          <label className="flex cursor-pointer items-start gap-3 rounded-[var(--radius-md)] border border-[var(--color-border-subtle)] p-3">
            <input
              type="radio"
              name="tokenTransport"
              value="body"
              checked={tokenTransport === "body"}
              onChange={() => setTokenTransport("body")}
              disabled={saving}
              className="mt-1"
            />
            <div>
              <p className="text-body font-medium text-[var(--color-text-primary)]">
                Body (localStorage)
              </p>
              <p className="text-caption text-[var(--color-text-secondary)]">
                Refresh tokens are returned in JSON and managed by the SDK.
                Works from any origin.
              </p>
            </div>
          </label>

          <label
            className={`flex items-start gap-3 rounded-[var(--radius-md)] border border-[var(--color-border-subtle)] p-3 ${
              cookieAllowedByDomain
                ? "cursor-pointer"
                : "cursor-not-allowed opacity-60"
            }`}
          >
            <input
              type="radio"
              name="tokenTransport"
              value="cookie"
              checked={tokenTransport === "cookie"}
              onChange={() => setTokenTransport("cookie")}
              disabled={saving || !cookieAllowedByDomain}
              className="mt-1"
            />
            <div>
              <p className="text-body flex flex-wrap items-center gap-2 font-medium text-[var(--color-text-primary)]">
                Cookie (HttpOnly on custom domain)
                {proBadge}
              </p>
              <p className="text-caption text-[var(--color-text-secondary)]">
                {cookieAllowedByDomain
                  ? "Refresh tokens are stored in a host-only HttpOnly cookie on your active custom domain."
                  : "Requires an active custom domain below before enabling cookie mode."}
              </p>
            </div>
          </label>
        </div>

        {/* Custom domain section */}
        <div
          id="custom-domain"
          className="scroll-mt-24 space-y-3 border-t border-[var(--color-border-subtle)] pt-4"
        >
          <div className="flex items-center justify-between gap-3">
            <p className="text-body flex flex-wrap items-center gap-2 font-medium text-[var(--color-text-primary)]">
              Custom domain
              {proBadge}
            </p>
            <DomainStatusBadge status={domainStatus} />
          </div>
          <p className="text-caption">
            Run sign-in on your own address, such as auth.yourapp.com. It also
            unlocks cookie sessions.
          </p>

          {domainNeedsPro && (
            <Link
              href="/app/usage"
              className={buttonVariants({ variant: "secondary" })}
            >
              Upgrade to Pro to add a domain
            </Link>
          )}
          <div
            className="flex flex-wrap items-end gap-2"
            hidden={domainNeedsPro}
          >
            <div className="min-w-0 basis-full sm:flex-1 sm:basis-0">
              <Input
                label="Hostname"
                placeholder="auth.acme.com"
                value={domainInput}
                onChange={(e) => setDomainInput(e.target.value)}
                disabled={domainBusy}
              />
            </div>
            <Button
              type="button"
              variant="secondary"
              onClick={handleSaveDomain}
              disabled={
                domainBusy ||
                !domainInput.trim() ||
                domainInput.trim().toLowerCase() === (customDomainState ?? "")
              }
            >
              {customDomainState ? "Update" : "Set domain"}
            </Button>
            {customDomainState && (
              <>
                <Button
                  type="button"
                  variant="secondary"
                  onClick={handleVerifyDomain}
                  disabled={domainBusy}
                >
                  Re-verify
                </Button>
                <Button
                  type="button"
                  variant="danger"
                  onClick={() => setConfirmRemoveDomainOpen(true)}
                  disabled={domainBusy || savedTransport === "cookie"}
                >
                  Remove
                </Button>
              </>
            )}
          </div>

          {domainStatus === "active" && customDomainState && (
            <p className="text-caption text-[var(--color-warning)]">
              Remove the domain only after users have migrated back to body —
              removing an active domain can sign out users who have not migrated
              yet.
            </p>
          )}

          {domainError && (
            <p role="alert" className="text-caption text-[var(--color-danger)]">
              {domainError}
            </p>
          )}

          {domainInstructions && domainStatus !== "active" && (
            <div className="rounded-[var(--radius-md)] bg-[var(--color-surface-elevated)] p-3 font-mono text-xs space-y-1 break-all">
              <div>
                CNAME: {domainInstructions.cname.host} →{" "}
                {domainInstructions.cname.value}
              </div>
              <div>
                TXT: {domainInstructions.txt.host} ={" "}
                {domainInstructions.txt.value}
              </div>
            </div>
          )}

          {domainChecks && (
            <ul className="space-y-1.5">
              {domainChecks.map((c) => (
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
                    <strong className="uppercase">{c.name}:</strong> {c.message}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </Card>

      {/* Allowed origins editor */}
      <Card className="space-y-4 p-6">
        <div>
          <p className="text-body font-medium text-[var(--color-text-primary)]">
            Allowed origins
          </p>
          <p className="text-caption mt-1 text-[var(--color-text-secondary)]">
            Exact browser origins permitted to call your auth API (HTTPS
            required, except HTTP for localhost / 127.0.0.1).
          </p>
        </div>

        <div className="flex items-end gap-2">
          <div className="min-w-0 flex-1">
            <Input
              label="Add origin"
              placeholder="https://app.acme.com"
              value={newOrigin}
              onKeyDown={(e) => {
                if (e.key !== "Enter") return;
                e.preventDefault();
                handleAddOrigin();
              }}
              onChange={(e) => setNewOrigin(e.target.value)}
              disabled={saving}
            />
          </div>
          <Button
            type="button"
            variant="secondary"
            onClick={handleAddOrigin}
            disabled={saving || !newOrigin.trim()}
          >
            <Plus className="h-4 w-4" />
            Add
          </Button>
        </div>

        {originError && (
          <p role="alert" className="text-caption text-[var(--color-danger)]">
            {originError}
          </p>
        )}

        {allowedOrigins.length === 0 && (
          <p className="flex items-center gap-1.5 rounded-[var(--radius-md)] border border-[var(--color-warning)]/40 bg-[var(--color-warning)]/10 px-3 py-2 text-xs text-[var(--color-warning)]">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            In production, an empty allowed-origins list blocks all browser
            requests (including body mode). Add your frontend origins here.
          </p>
        )}

        {allowedOrigins.length > 0 && (
          <ul className="space-y-2">
            {allowedOrigins.map((origin) => {
              const warning = originWarnings.find(
                (w) => w.origin === origin && !w.sameSite
              );
              return (
                <li
                  key={origin}
                  className="flex items-center justify-between gap-2 rounded-[var(--radius-md)] border border-[var(--color-border-subtle)] px-3 py-2"
                >
                  <div className="min-w-0 space-y-0.5 break-all">
                    <span className="font-mono text-xs text-[var(--color-text-primary)]">
                      {origin}
                    </span>
                    {warning && (
                      <p className="flex items-center gap-1 text-xs text-[var(--color-warning)]">
                        <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                        {warning.message}
                      </p>
                    )}
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => handleRemoveOrigin(origin)}
                    disabled={saving}
                    aria-label={`Remove ${origin}`}
                  >
                    <Trash2 className="h-4 w-4 text-[var(--color-text-secondary)]" />
                  </Button>
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      {/* The form is taller than the screen, so saving follows the reader. */}
      {(dirty || saving) && (
        <div
          role="region"
          aria-label="Unsaved changes"
          className="sticky bottom-4 z-10 flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-md)] border border-[var(--color-border-strong)] bg-[var(--color-surface-raised)] px-4 py-3 shadow-lg"
        >
          <p className="text-body">You have unsaved changes</p>
          <div className="flex gap-2">
            <Button variant="ghost" onClick={discard} disabled={saving}>
              Discard
            </Button>
            <Button onClick={handleSaveClick} disabled={saving}>
              {saving ? "Saving…" : "Save changes"}
            </Button>
          </div>
        </div>
      )}

      <Dialog
        open={confirmTransportOpen}
        onOpenChange={setConfirmTransportOpen}
        title="Switch token transport?"
        description="Switching does not sign users out — active sessions move over automatically on their next token refresh."
      >
        <div className="flex justify-end gap-2 pt-2">
          <Button
            variant="ghost"
            onClick={() => setConfirmTransportOpen(false)}
            disabled={saving}
          >
            Cancel
          </Button>
          <Button variant="primary" onClick={performSave} disabled={saving}>
            {saving ? "Saving…" : "Confirm switch"}
          </Button>
        </div>
      </Dialog>

      <Dialog
        open={confirmRemoveDomainOpen}
        onOpenChange={setConfirmRemoveDomainOpen}
        title="Remove custom domain?"
        description="Remove the domain only after users have migrated back to body. Removing an active domain can sign out users who are still on cookie transport."
      >
        <div className="flex justify-end gap-2 pt-2">
          <Button
            variant="ghost"
            onClick={() => setConfirmRemoveDomainOpen(false)}
            disabled={domainBusy}
          >
            Cancel
          </Button>
          <Button
            variant="danger"
            onClick={handleDeleteDomain}
            disabled={domainBusy}
          >
            {domainBusy ? "Removing…" : "Remove domain"}
          </Button>
        </div>
      </Dialog>
    </div>
  );
}
