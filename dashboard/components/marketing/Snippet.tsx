import { CodeWindow } from "@/components/marketing/CodeWindow";

/** A copyable code block for the docs pages. */
export function Snippet({ file, code }: { file?: string; code: string }) {
  const text = code.replace(/^\n/, "").replace(/\s+$/, "");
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
        {text}
      </pre>
    </CodeWindow>
  );
}
