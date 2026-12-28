import "server-only";
import Prism from "prismjs";
// Each adds itself to Prism; tsx needs the two before it.
import "prismjs/components/prism-typescript";
import "prismjs/components/prism-jsx";
import "prismjs/components/prism-tsx";
import type { CodeKind, CodeToken } from "@/lib/code-tokens";

/*
 * Colours whole source files the way VS Code does. Prism finds the parts; this
 * file says which colour each gets. Server only: the pages are drawn when the
 * site is built, so browsers never download Prism.
 */

const LANGUAGES: Record<string, string> = {
  ts: "typescript",
  tsx: "tsx",
  js: "javascript",
  html: "markup",
};

/** The keywords VS Code draws in the second keyword colour. */
const CONTROL = new Set(
  "as await break case catch continue default do else export finally for from if import return switch throw try while".split(
    " "
  )
);

const KINDS: Record<string, CodeKind | "code" | "text"> = {
  comment: "comment",
  string: "string",
  "template-string": "string",
  "attr-value": "string",
  regex: "string",
  number: "number",
  boolean: "keyword",
  function: "function",
  "class-name": "component",
  builtin: "component",
  "attr-name": "property",
  "literal-property": "property",
  tag: "tag",
  doctype: "bracket",
  // Code inside something else: {…} in JSX, ${…} in a string, <script>.
  script: "code",
  interpolation: "code",
  "plain-text": "text",
};

/** Names that Prism leaves as they are: variables, and Types. */
function names(text: string): CodeToken[] {
  return text
    .split(/([A-Za-z_$][\w$]*)/)
    .filter(Boolean)
    .map((part) =>
      /^[A-Z]/.test(part) && !/^[A-Z0-9]+_/.test(part)
        ? { text: part, kind: "component" }
        : /^[A-Za-z_$]/.test(part)
          ? { text: part, kind: "property" }
          : { text: part }
    );
}

function flatten(
  stream: Prism.TokenStream,
  around: CodeKind | "code" | "text"
): CodeToken[] {
  if (typeof stream === "string") {
    if (around === "code") return names(stream);
    return [{ text: stream, kind: around === "text" ? undefined : around }];
  }
  if (Array.isArray(stream)) return stream.flatMap((t) => flatten(t, around));

  const content = stream.content;
  if (stream.type === "keyword" && typeof content === "string") {
    return [
      { text: content, kind: CONTROL.has(content) ? "control" : "keyword" },
    ];
  }
  if (stream.type === "punctuation" || stream.type === "operator") {
    const text = String(content);
    // The quotes of an attribute belong to its value; < and > to the tag.
    if (around === "string" && text !== "=") return [{ text, kind: "string" }];
    if (around === "tag") return [{ text, kind: "bracket" }];
    return [{ text }];
  }
  return flatten(content, KINDS[stream.type] ?? around);
}

export function sourceTokens(file: string, code: string): CodeToken[] {
  const language = LANGUAGES[file.split(".").pop() ?? ""];
  if (!language) throw new Error(`No colours for ${file}`);
  const env = {
    code,
    language,
    grammar: Prism.languages[language],
    tokens: [] as (string | Prism.Token)[],
  };
  Prism.hooks.run("before-tokenize", env);
  env.tokens = Prism.tokenize(env.code, env.grammar);
  // Without this hook, the words between JSX tags count as code.
  Prism.hooks.run("after-tokenize", env);
  const tokens = flatten(env.tokens, language === "markup" ? "text" : "code");
  // A capital doesn't always mean a type: `function GET(`, `{ Authorization: … }`.
  tokens.forEach((token, i) => {
    if (token.kind !== "component") return;
    if (tokens[i - 2]?.text === "function") token.kind = "function";
    else if (tokens[i + 1]?.text.startsWith(":")) token.kind = "property";
  });
  // Fewer elements on the page: neighbours of one colour become one.
  return tokens.reduce<CodeToken[]>((all, token) => {
    const last = all.at(-1);
    if (last && last.kind === token.kind) last.text += token.text;
    else all.push({ ...token });
    return all;
  }, []);
}
