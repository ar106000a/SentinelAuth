"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import { AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Dialog } from "@/components/ui/Dialog";
import {
  SettingRow,
  SettingRowError,
  SettingRowSkeleton,
} from "@/components/ui/SettingRow";
import { Switch } from "@/components/ui/Switch";
import { TabPanel, Tabs } from "@/components/ui/Tabs";
import { AppDetailsCard } from "@/components/app/AppDetailsCard";
import { BotCheckCard } from "@/components/app/BotCheckCard";
import {
  CustomDomainSetting,
  ProBadge,
} from "@/components/app/CustomDomainSetting";
import { EditableList } from "@/components/app/EditableList";
import { GoogleSignInCard } from "@/components/app/GoogleSignInCard";
import { MobileAppsCard } from "@/components/app/MobileAppsCard";
import { RiskThresholdSlider } from "@/components/app/RiskThresholdSlider";
import { YourLoginCards } from "@/components/app/YourLoginCards";
import {
  fetchAnalyticsOverview,
  fetchTenantSettings,
  updateTenantSettings,
  fetchDomainState,
  ApiError,
  type DomainState,
  type PlanSummary,
  type TenantSettingsDetail,
  type TokenTransportChoice,
} from "@/lib/api";
import { cn } from "@/lib/cn";
import { useToast } from "@/lib/toast";

const TABS = [
  { value: "general", label: "General" },
  { value: "risk", label: "Risk" },
  { value: "sign-in", label: "Sign-in methods" },
  { value: "sessions", label: "Sessions and domain" },
  { value: "your-login", label: "Your login" },
] as const;
type TabName = (typeof TABS)[number]["value"];

/** The tab a link such as /app/settings#custom-domain is about. */
function tabFromHash(): TabName | undefined {
  const hash = window.location.hash.slice(1);
  if (hash === "custom-domain") return "sessions";
  return TABS.find((t) => t.value === hash)?.value;
}

/** What "Save changes" sends. Always all of it: the API replaces the list. */
interface Form {
  riskThreshold: number;
  failOpen: boolean;
  allowedOrigins: string[];
  tokenTransport: TokenTransportChoice;
}

const formOf = (s: TenantSettingsDetail): Form => ({
  riskThreshold: s.riskThreshold,
  failOpen: s.failOpen,
  allowedOrigins: s.allowedOrigins,
  tokenTransport: s.tokenTransport,
});

export function SettingsForm({
  tenantId,
  tenantName,
  plan,
}: {
  tenantId: string;
  tenantName: string;
  plan: PlanSummary;
}) {
  const { toast } = useToast();
  const [tab, setTab] = useState<TabName>("general");
  // Nothing can be edited until the current settings are here: saving before
  // that would replace the origins list with an empty one.
  const [settings, setSettings] = useState<TenantSettingsDetail | null>(null);
  const [form, setForm] = useState<Form | null>(null);
  const [domain, setDomain] = useState<DomainState | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [originError, setOriginError] = useState<string | null>(null);
  const [confirmTransport, setConfirmTransport] = useState(false);
  const [saving, setSaving] = useState(false);

  const load = useCallback(
    () =>
      Promise.all([fetchTenantSettings(), fetchDomainState()])
        .then(([s, d]) => {
          setSettings(s);
          setForm(formOf(s));
          setDomain(d);
          setLoadError(false);
        })
        .catch(() => setLoadError(true)),
    []
  );
  useEffect(() => void load(), [load]);

  useEffect(() => {
    const open = () => {
      const named = tabFromHash();
      if (named) setTab(named);
    };
    open();
    window.addEventListener("hashchange", open);
    return () => window.removeEventListener("hashchange", open);
  }, []);

  // The browser looked for #custom-domain before the section was there.
  const ready = domain !== null;
  useEffect(() => {
    if (ready && tab === "sessions" && location.hash === "#custom-domain") {
      document.getElementById("custom-domain")?.scrollIntoView();
    }
  }, [ready, tab]);

  const openTab = (next: TabName) => {
    setTab(next);
    // A reload, or a link someone sends, opens the same tab.
    window.history.replaceState(null, "", `#${next}`);
  };

  const set = (change: Partial<Form>) =>
    setForm((f) => (f ? { ...f, ...change } : f));
  const changed = (...keys: (keyof Form)[]) =>
    Boolean(
      form &&
      settings &&
      keys.some((k) => JSON.stringify(form[k]) !== JSON.stringify(settings[k]))
    );
  const unsaved: Partial<Record<TabName, boolean>> = {
    general: changed("allowedOrigins"),
    risk: changed("riskThreshold", "failOpen"),
    sessions: changed("tokenTransport"),
  };
  const dirty = Object.values(unsaved).some(Boolean);

  const save = async () => {
    if (!form) return;
    setSaving(true);
    setOriginError(null);
    try {
      await updateTenantSettings({ ...form });
      await load();
      toast({ variant: "success", title: "Settings saved" });
    } catch (err) {
      const message =
        err instanceof ApiError
          ? err.message
          : "Check your connection and try again.";
      if (err instanceof ApiError && err.code === "VALIDATION_ERROR") {
        setOriginError(message);
        if (unsaved.general) openTab("general");
      }
      toast({
        variant: "danger",
        title: "Couldn't save settings",
        description: message,
      });
    } finally {
      setSaving(false);
      setConfirmTransport(false);
    }
  };

  const discard = () => {
    if (settings) setForm(formOf(settings));
    setOriginError(null);
  };

  /** A part that needs the loaded settings, or what is there instead. */
  const loaded = (
    title: string,
    part: (form: Form, settings: TenantSettingsDetail) => ReactNode
  ) =>
    form && settings ? (
      part(form, settings)
    ) : loadError ? (
      <SettingRowError title={title} onRetry={() => void load()} />
    ) : (
      <SettingRowSkeleton />
    );

  return (
    <div className="space-y-5">
      <Tabs
        label="Settings"
        tabs={TABS.map((t) => ({
          ...t,
          note: unsaved[t.value] ? "Unsaved changes" : undefined,
        }))}
        value={tab}
        onChange={openTab}
      />

      <TabPanel value="general" current={tab}>
        <Card>
          <AppDetailsCard tenantId={tenantId} initialName={tenantName} />
          {loaded("Allowed origins", (f, s) => (
            <AllowedOrigins
              origins={f.allowedOrigins}
              onChange={(allowedOrigins) => set({ allowedOrigins })}
              warnings={s.originWarnings}
              error={originError}
              onError={setOriginError}
              disabled={saving}
            />
          ))}
          <MobileAppsCard />
        </Card>
      </TabPanel>

      <TabPanel value="risk" current={tab}>
        <Card signal>
          {loaded("Risk threshold", (f, s) => (
            <>
              <SettingRow
                title="Risk threshold"
                htmlFor="risk-threshold"
                description="Logins scoring at or above this threshold are challenged with MFA instead of passing straight through."
              >
                <RiskThresholdSlider
                  id="risk-threshold"
                  value={f.riskThreshold}
                  onChange={(riskThreshold) => set({ riskThreshold })}
                  disabled={saving}
                />
                <ReachedThreshold key={s.riskThreshold} />
              </SettingRow>
              <SettingRow
                title="Fail open on engine failure"
                description={
                  f.failOpen
                    ? "While the risk engine is down, a login counts as 0.5: with a threshold above that, people get in as usual."
                    : "While the risk engine is down, every login needs a code. Nobody is locked out, but each one sends an email."
                }
              >
                <Switch
                  checked={f.failOpen}
                  onCheckedChange={(failOpen) => set({ failOpen })}
                  disabled={saving}
                  label="Fail open on engine failure"
                />
              </SettingRow>
            </>
          ))}
        </Card>
      </TabPanel>

      <TabPanel value="sign-in" current={tab}>
        <Card>
          <GoogleSignInCard />
          <BotCheckCard />
        </Card>
      </TabPanel>

      <TabPanel value="sessions" current={tab}>
        <Card>
          {loaded(
            "Token transport",
            (f, s) =>
              domain && (
                <>
                  <TokenTransport
                    plan={plan}
                    value={f.tokenTransport}
                    onChange={(tokenTransport) => set({ tokenTransport })}
                    effective={domain.effectiveMode}
                    cookieAllowed={
                      domain.status === "active" ||
                      domain.effectiveMode === "cookie"
                    }
                    disabled={saving}
                  />
                  <CustomDomainSetting
                    plan={plan}
                    state={domain}
                    onState={setDomain}
                    usesCookies={s.tokenTransport === "cookie"}
                  />
                </>
              )
          )}
        </Card>
      </TabPanel>

      <TabPanel value="your-login" current={tab}>
        <Card>
          <YourLoginCards />
        </Card>
      </TabPanel>

      {/* One bar for all tabs: saving sends what changed in any of them. */}
      {(dirty || saving) && (
        <div
          role="region"
          aria-label="Unsaved changes"
          className="sticky bottom-4 z-10 flex items-center justify-between gap-2 rounded-[var(--radius-md)] border border-[var(--color-border-strong)] bg-[var(--color-surface-raised)] py-2.5 pl-4 pr-2.5 sm:pl-5 shadow-lg"
        >
          <p className="text-body whitespace-nowrap">Unsaved changes</p>
          <div className="flex gap-2">
            <Button
              variant="ghost"
              className="max-sm:px-3"
              onClick={discard}
              disabled={saving}
            >
              Discard
            </Button>
            <Button
              className="max-sm:px-3"
              onClick={() =>
                unsaved.sessions ? setConfirmTransport(true) : void save()
              }
              disabled={saving}
            >
              {saving ? "Saving…" : "Save changes"}
            </Button>
          </div>
        </div>
      )}

      <Dialog
        open={confirmTransport}
        onOpenChange={setConfirmTransport}
        title="Switch token transport?"
        description="Switching does not sign users out — active sessions move over automatically on their next token refresh."
      >
        <div className="flex justify-end gap-2">
          <Button
            variant="ghost"
            onClick={() => setConfirmTransport(false)}
            disabled={saving}
          >
            Cancel
          </Button>
          <Button onClick={() => void save()} disabled={saving}>
            {saving ? "Saving…" : "Confirm switch"}
          </Button>
        </div>
      </Dialog>
    </div>
  );
}

/** How often the saved threshold was reached. Only a hint: no news if it fails. */
function ReachedThreshold() {
  const [text, setText] = useState<string | null>(null);
  useEffect(() => {
    fetchAnalyticsOverview(30)
      .then(({ riskBands, riskThreshold, totals }) => {
        const scored = riskBands.reduce((sum, b) => sum + b.count, 0);
        if (scored === 0) return;
        const n = (value: number) => value.toLocaleString("en-US");
        setText(
          `In the last 30 days, ${n(totals.highRiskAttempts)} of ${n(scored)} scored sign-ins reached ${riskThreshold.toFixed(2)}.`
        );
      })
      .catch(() => {});
  }, []);
  return text && <p className="text-caption mt-3">{text}</p>;
}

function AllowedOrigins({
  origins,
  onChange,
  warnings,
  error,
  onError,
  disabled,
}: {
  origins: string[];
  onChange: (origins: string[]) => void;
  warnings: TenantSettingsDetail["originWarnings"];
  error: string | null;
  onError: (error: string | null) => void;
  disabled: boolean;
}) {
  return (
    <SettingRow
      title="Allowed origins"
      description="Exact browser origins permitted to call your auth API (HTTPS required, except HTTP for localhost / 127.0.0.1)."
    >
      <EditableList
        inputLabel="Add origin"
        listLabel="Your allowed origins"
        placeholder="https://app.acme.com"
        items={origins}
        error={error}
        disabled={disabled}
        onAdd={(origin) => {
          if (origins.includes(origin)) {
            onError("Origin is already in the list.");
            return false;
          }
          onError(null);
          onChange([...origins, origin]);
          return true;
        }}
        onRemove={(origin) => onChange(origins.filter((o) => o !== origin))}
        noteFor={(origin) => {
          const warning = warnings.find(
            (w) => w.origin === origin && !w.sameSite
          );
          return (
            warning && (
              <span className="mt-0.5 flex items-start gap-1.5 text-xs text-[var(--color-warning)]">
                <AlertTriangle
                  className="mt-px h-3.5 w-3.5 shrink-0"
                  aria-hidden="true"
                />
                {warning.message}
              </span>
            )
          );
        }}
      >
        {origins.length === 0 && (
          <p className="text-caption flex items-start gap-2 text-[var(--color-warning)]">
            <AlertTriangle
              className="mt-0.5 h-4 w-4 shrink-0"
              aria-hidden="true"
            />
            In production, an empty allowed-origins list blocks all browser
            requests (including body mode). Add your frontend origins here.
          </p>
        )}
      </EditableList>
    </SettingRow>
  );
}

function TokenTransport({
  plan,
  value,
  onChange,
  effective,
  cookieAllowed,
  disabled,
}: {
  plan: PlanSummary;
  value: TokenTransportChoice;
  onChange: (value: TokenTransportChoice) => void;
  effective: TokenTransportChoice;
  cookieAllowed: boolean;
  disabled: boolean;
}) {
  const options = [
    {
      value: "body" as const,
      title: "Body (localStorage)",
      text: "Refresh tokens are returned in JSON and managed by the SDK. Works from any origin.",
      allowed: true,
    },
    {
      value: "cookie" as const,
      title: "Cookie (HttpOnly on custom domain)",
      text: cookieAllowed
        ? "Refresh tokens are stored in a host-only HttpOnly cookie on your active custom domain."
        : "Requires an active custom domain below before enabling cookie mode.",
      allowed: cookieAllowed,
    },
  ];
  return (
    <SettingRow
      title="Token transport"
      description={
        <>
          Where your users&apos; refresh tokens live. Effective mode right now:{" "}
          <strong className="font-medium text-[var(--color-text-primary)]">
            {effective}
          </strong>
        </>
      }
    >
      <div
        role="radiogroup"
        aria-label="Token transport"
        className="space-y-2.5"
      >
        {options.map((o) => (
          <label
            key={o.value}
            className={cn(
              "flex items-start gap-3 rounded-[var(--radius-sm)] border border-[var(--color-border-strong)] p-3.5 has-checked:border-[var(--color-text-secondary)]",
              o.allowed &&
                "cursor-pointer hover:bg-[var(--color-surface-hover)]"
            )}
          >
            <input
              type="radio"
              name="tokenTransport"
              value={o.value}
              checked={value === o.value}
              onChange={() => onChange(o.value)}
              disabled={disabled || !o.allowed}
              className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--color-text-primary)]"
            />
            <span>
              <span className="text-body flex flex-wrap items-center gap-2 font-medium">
                {o.title}
                {o.value === "cookie" && <ProBadge plan={plan} />}
              </span>
              <span className="text-caption block">{o.text}</span>
            </span>
          </label>
        ))}
      </div>
    </SettingRow>
  );
}
