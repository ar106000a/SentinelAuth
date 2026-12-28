import { CodeWindow } from "@/components/marketing/CodeWindow";
import {
  CODE_CLASS,
  envTokens,
  shellTokens,
  type CodeToken,
} from "@/lib/code-tokens";

/** The text exactly as shown and copied. */
export const trimCode = (code: string) =>
  code.replace(/^\n/, "").replace(/\s+$/, "");

/**
 * A copyable code block. Commands and .env files are coloured here; for source
 * files, pass the `tokens` from lib/source-tokens.ts (server only).
 */
export function Snippet({
  file,
  code,
  language = "shell",
  tokens,
}: {
  file?: string;
  code: string;
  language?: "shell" | "env" | "text";
  tokens?: CodeToken[];
}) {
  const text = trimCode(code);
  const parts =
    tokens ??
    (language === "shell"
      ? shellTokens(text)
      : language === "env"
        ? envTokens(text)
        : [{ text }]);
  return (
    <CodeWindow filename={file} copyText={text} className="my-5 shadow-none">
      {/* The root layout doesn't load the JetBrains Mono variable today, so
          name a system monospace fallback here rather than via --font-mono. */}
      <pre
        className="text-xs leading-relaxed text-[var(--color-text-primary)] sm:text-[0.8125rem]"
        style={{
          fontFamily:
            "var(--font-jetbrains-mono, ui-monospace), ui-monospace, SFMono-Regular, Menlo, monospace",
        }}
      >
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
    </CodeWindow>
  );
}
