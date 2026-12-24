"use client";

import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/Button";
import { CopyableField } from "@/components/ui/SecretReveal";
import { OtpInput } from "@/components/auth/OtpInput";
import { RecoveryCodes } from "@/components/two-factor/RecoveryCodes";
import { errorText, type NewPhone } from "@/lib/api";

interface NewPhoneFlowProps {
  phone: NewPhone;
  /** Checks the app's first code and returns the new recovery codes. */
  confirm: (setupToken: string, code: string) => Promise<string[]>;
  /** The codes are saved: makes it count. */
  finish: (setupToken: string) => Promise<void>;
  doneLabel: string;
}

/** Scan the QR code, enter the first code, save the recovery codes. */
export function NewPhoneFlow({
  phone,
  confirm,
  finish,
  doneLabel,
}: NewPhoneFlowProps) {
  const [code, setCode] = useState("");
  const [codes, setCodes] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async (step: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await step();
    } catch (err) {
      setCode("");
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  if (codes) {
    return (
      <RecoveryCodes
        codes={codes}
        doneLabel={doneLabel}
        busy={busy}
        error={error}
        onSaved={() => void run(() => finish(phone.setupToken))}
      />
    );
  }

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => setCodes(await confirm(phone.setupToken, code)));
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <p className="text-body text-[var(--color-text-secondary)]">
        Scan this with an authenticator app, such as Google Authenticator or
        1Password. Then enter the code it shows.
      </p>
      <img
        src={phone.qrCodeDataUri}
        alt="QR code for your authenticator app"
        className="mx-auto h-44 w-44 rounded-[var(--radius-sm)] bg-white p-2"
      />
      <CopyableField
        label="Can't scan it? Enter this key"
        value={phone.secret}
      />
      <OtpInput value={code} onChange={setCode} disabled={busy} />
      {error && (
        <p role="alert" className="text-caption text-[var(--color-danger)]">
          {error}
        </p>
      )}
      <Button
        type="submit"
        variant="primary"
        className="w-full"
        disabled={busy || code.length !== 6}
      >
        {busy ? "Checking…" : "Continue"}
      </Button>
    </form>
  );
}
