/** What a piece of code is, for its colour: --color-code-<kind> in globals.css. */
export type CodeKind =
  | "keyword"
  | "control"
  | "string"
  | "number"
  | "function"
  | "component"
  | "property"
  | "tag"
  | "bracket"
  | "comment";

export interface CodeToken {
  text: string;
  /** Left out: the normal text colour. */
  kind?: CodeKind;
}

export const CODE_CLASS: Record<CodeKind, string> = {
  keyword: "text-[var(--color-code-keyword)]",
  control: "text-[var(--color-code-control)]",
  string: "text-[var(--color-code-string)]",
  number: "text-[var(--color-code-number)]",
  function: "text-[var(--color-code-function)]",
  component: "text-[var(--color-code-component)]",
  property: "text-[var(--color-code-property)]",
  tag: "text-[var(--color-code-tag)]",
  bracket: "text-[var(--color-code-bracket)]",
  comment: "text-[var(--color-code-comment)]",
};

/** Commands: the program, its options and the rest. */
export function shellTokens(code: string): CodeToken[] {
  let first = true;
  return code.split(/(\s+)/).map((text) => {
    if (!text.trim()) {
      if (text.includes("\n")) first = true;
      return { text };
    }
    const kind = first
      ? "function"
      : text.startsWith("-")
        ? "keyword"
        : "string";
    first = false;
    return { text, kind };
  });
}

/** NAME=value lines, and # comments. */
export function envTokens(code: string): CodeToken[] {
  return code.split(/(\n)/).flatMap((line): CodeToken[] => {
    if (line.trimStart().startsWith("#")) {
      return [{ text: line, kind: "comment" }];
    }
    const at = line.indexOf("=");
    if (at < 0) return [{ text: line }];
    return [
      { text: line.slice(0, at), kind: "property" },
      { text: "=" },
      { text: line.slice(at + 1), kind: "string" },
    ];
  });
}

/** The text exactly as shown and copied. */
export const trimCode = (code: string) =>
  code.replace(/^\n/, "").replace(/\s+$/, "");
