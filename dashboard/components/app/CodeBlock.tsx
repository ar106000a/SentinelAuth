"use client";

import { useState } from "react";
import { Check, Copy } from "lucide-react";
import { trimCode } from "@/components/marketing/Snippet";
import {
  CODE_CLASS,
  envTokens,
  shellTokens,
  type CodeToken,
} from "@/lib/code-tokens";

/**
 * Something to copy into a terminal, an assistant or a file. Long lines wrap,
 * so all of it is in view; what is copied stays one line.
 */
export function CodeBlock({
  title,
  code,
  language = "shell",
}: {
  title: string;
  code: string;
  language?: "shell" | "env" | "text";
}) {
  const [copied, setCopied] = useState(false);
  const text = trimCode(code);
  const parts: CodeToken[] =
    language === "shell"
      ? shellTokens(text)
      : language === "env"
        ? envTokens(text)
        : [{ text }];

  const copy = async () => {
    await navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div className="overflow-hidden rounded-[var(--radius-sm)] border border-[var(--color-border-strong)] bg-[var(--color-base)]">
      <div className="flex h-9 items-center justify-between border-b border-[var(--color-border)] pl-3.5 pr-1">
        <span className="text-caption">{title}</span>
        <button
          type="button"
          onClick={() => void copy()}
          aria-label={`Copy ${title}`}
          className="flex h-7 items-center gap-1.5 rounded-[var(--radius-sm)] px-2 text-xs font-medium text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text-primary)]"
        >
          {copied ? (
            <Check className="h-3.5 w-3.5" aria-hidden="true" />
          ) : (
            <Copy className="h-3.5 w-3.5" aria-hidden="true" />
          )}
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
      <pre className="whitespace-pre-wrap p-3.5 font-mono text-[0.8125rem] leading-relaxed [overflow-wrap:anywhere]">
        {parts.map((part, i) =>
          part.kind ? (
            <span key={i} className={CODE_CLASS[part.kind]}>
              {part.text}
            </span>
          ) : (
            part.text
          )
        )}
      </pre>
    </div>
  );
}
