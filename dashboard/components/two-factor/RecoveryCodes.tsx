"use client";

import { useEffect, useState } from "react";
import { Check, Copy, Download } from "lucide-react";
import { Button } from "@/components/ui/Button";

interface RecoveryCodesProps {
  codes: string[];
  doneLabel: string;
  busy: boolean;
  error: string | null;
  onSaved: () => void;
}

/**
 * New recovery codes, shown once. Nothing has changed yet: what the codes are
 * for only counts after "I saved them", so leaving here locks nobody out.
 */
export function RecoveryCodes({
  codes,
  doneLabel,
  busy,
  error,
  onSaved,
}: RecoveryCodesProps) {
  const [saved, setSaved] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, []);

  const copy = async () => {
    await navigator.clipboard.writeText(codes.join("\n"));
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  const download = () => {
    const text = `SentinelAuth recovery codes\n${new Date().toLocaleString()}\n\nEach code replaces your phone once when you sign in.\n\n${codes.join("\n")}\n`;
    const url = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "sentinelauth-recovery-codes.txt";
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-4">
      <div className="space-y-1">
        <h3 className="text-body font-medium text-[var(--color-text-primary)]">
          Save your recovery codes
        </h3>
        <p className="text-caption">
          If you lose your phone, one of these and your password let you in.
          Each works once. We can&apos;t show them again.
        </p>
      </div>

      <ul className="text-data grid gap-x-6 gap-y-1.5 rounded-[var(--radius-sm)] border border-[var(--color-border-strong)] bg-[var(--color-surface-raised)] p-3 text-xs text-[var(--color-text-primary)]">
        {codes.map((code) => (
          <li key={code} className="whitespace-nowrap">
            {code}
          </li>
        ))}
      </ul>

      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" size="sm" onClick={() => void copy()}>
          {copied ? (
            <Check className="h-4 w-4" aria-hidden="true" />
          ) : (
            <Copy className="h-4 w-4" aria-hidden="true" />
          )}
          {copied ? "Copied" : "Copy"}
        </Button>
        <Button variant="secondary" size="sm" onClick={download}>
          <Download className="h-4 w-4" aria-hidden="true" />
          Download
        </Button>
      </div>

      <label className="flex items-start gap-2.5">
        <input
          type="checkbox"
          checked={saved}
          onChange={(e) => setSaved(e.target.checked)}
          className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--color-text-primary)]"
        />
        <span className="text-caption">
          I saved these somewhere other than my phone.
        </span>
      </label>

      {error && (
        <p role="alert" className="text-caption text-[var(--color-danger)]">
          {error}
        </p>
      )}

      <Button
        variant="primary"
        className="w-full"
        disabled={!saved || busy}
        onClick={onSaved}
      >
        {busy ? "Saving…" : doneLabel}
      </Button>
    </div>
  );
}
