"use client";

import { type FormEvent, useState } from "react";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { SettingRow } from "@/components/ui/SettingRow";
import { ApiError, setExtraEmailsCap, type BillingOverview } from "@/lib/api";
import { usd } from "@/lib/pricing";
import { useToast } from "@/lib/toast";

const n = (value: number) => value.toLocaleString("en-US");

/** Lets a Pro app pay for emails over its limit, up to a monthly maximum. */
export function ExtraEmails({
  billing,
  onChange,
}: {
  billing: BillingOverview;
  onChange: (billing: BillingOverview) => void;
}) {
  const { toast } = useToast();
  const { available, capUsd, usdPerThousand, maxCapUsd, costUsd } =
    billing.extraEmails;
  const [amount, setAmount] = useState(String(capUsd ?? 10));
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  const value = Number(amount);
  const valid = Number.isInteger(value) && value >= 1 && value <= maxCapUsd;

  const save = async (cap: number | null) => {
    setBusy(true);
    try {
      onChange(await setExtraEmailsCap(cap));
      toast({
        variant: "success",
        title:
          cap === null
            ? "Extra emails are off"
            : `Extra emails are on, up to ${usd(cap)} a month`,
      });
    } catch (err) {
      toast({
        variant: "danger",
        title:
          err instanceof ApiError
            ? err.message
            : "Something went wrong. Try again.",
      });
    } finally {
      setBusy(false);
    }
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!valid) {
      setError(`Enter a whole amount from $1 to ${usd(maxCapUsd)}.`);
      return;
    }
    setError(undefined);
    void save(value);
  };

  return (
    <SettingRow
      title={`Extra emails: ${capUsd === null ? "off" : available ? "on" : "paused"}`}
      description={
        <>
          Keep sign-ups open after {n(billing.limits.emails)} emails for{" "}
          {usd(usdPerThousand)} per 1,000 extra. Only full thousands are
          charged, on your next monthly bill, and never more than the maximum
          you set. Sales tax may be added.
        </>
      }
    >
      <div className="space-y-4">
        {(capUsd !== null || billing.usage.extraEmails > 0) && (
          <p className="text-body">
            This month: {n(billing.usage.extraEmails)} extra emails,{" "}
            {usd(costUsd)}
            {capUsd !== null && ` of your ${usd(capUsd)} maximum`}.
          </p>
        )}

        {available ? (
          <form
            onSubmit={submit}
            noValidate
            className="flex flex-wrap items-end gap-2"
          >
            <div className="w-48">
              <Input
                label="Monthly maximum (US$)"
                inputMode="numeric"
                value={amount}
                error={error}
                onChange={(e) => setAmount(e.target.value.trim())}
              />
            </div>
            <Button type="submit" disabled={busy || value === capUsd}>
              {capUsd === null ? "Turn on extra emails" : "Save maximum"}
            </Button>
            {capUsd !== null && (
              <Button
                type="button"
                variant="ghost"
                disabled={busy}
                onClick={() => void save(null)}
              >
                Turn off
              </Button>
            )}
            {valid && (
              <p className="text-caption w-full">
                {usd(value)} covers{" "}
                {n(Math.round((value / usdPerThousand) * 1000))} extra emails a
                month.
              </p>
            )}
          </form>
        ) : (
          <p className="text-caption">
            {billing.subscription?.endsAt
              ? "Not available once Pro is cancelled. Extra emails you already used are charged now."
              : "Not available until your overdue payment goes through."}
          </p>
        )}
      </div>
    </SettingRow>
  );
}
