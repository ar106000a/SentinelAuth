"use client";

import { useState, type FormEvent, type ReactNode } from "react";
import { Button, type ButtonProps } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { errorText, type OwnerProof } from "@/lib/api";

interface OwnerProofFormProps {
  /** Two-factor is on, so the app's code is needed as well. */
  needsCode: boolean;
  submitLabel: string;
  variant?: ButtonProps["variant"];
  onSubmit: (proof: OwnerProof) => Promise<void>;
  onCancel: () => void;
  /** Above the fields. */
  children?: ReactNode;
  /** Below the fields, such as the new password. */
  moreFields?: ReactNode;
}

/** Asks for the password (and app code) again, before a sensitive change. */
export function OwnerProofForm({
  needsCode,
  submitLabel,
  variant = "primary",
  onSubmit,
  onCancel,
  children,
  moreFields,
}: OwnerProofFormProps) {
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await onSubmit({ password, ...(needsCode ? { code } : {}) });
    } catch (err) {
      setCode("");
      setError(errorText(err));
      setBusy(false);
    }
  };

  return (
    <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
      {children}
      <Input
        label="Your dashboard password"
        type="password"
        autoComplete="current-password"
        required
        autoFocus
        disabled={busy}
        value={password}
        onChange={(e) => setPassword(e.target.value)}
      />
      {needsCode && (
        <Input
          label="Code from your authenticator app"
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="[0-9]{6}"
          maxLength={6}
          title="6 digits"
          required
          disabled={busy}
          value={code}
          onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
        />
      )}
      {moreFields}
      {error && (
        <p role="alert" className="text-caption text-[var(--color-danger)]">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={onCancel} disabled={busy}>
          Cancel
        </Button>
        <Button type="submit" variant={variant} disabled={busy}>
          {busy ? "Checking…" : submitLabel}
        </Button>
      </div>
    </form>
  );
}
