/** docs.sentinelauth.org: what it says about the API has to be true. */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { DOCS_PAGES } from "../services/visits.service.js";

const ROOT = path.resolve(__dirname, "../../..");
const PAGES = path.join(ROOT, "docs-site/src/content/docs");
const files = (dir: string, ending: RegExp): string[] =>
  (readdirSync(dir, { recursive: true }) as string[]).filter((file) =>
    ending.test(file)
  );

describe("the documentation", () => {
  it("has every page on the visit counter's list", () => {
    const pages = files(PAGES, /\.mdx$/).map((file) =>
      `/docs/${file.replace(/\.mdx$/, "")}`.replace(/\/index$/, "")
    );
    expect([...DOCS_PAGES].sort()).toEqual([...pages, "/docs/api"].sort());
  });

  it("explains only error codes that exist", () => {
    const source = files(path.join(ROOT, "api/src"), /\.ts$/)
      .filter((file) => !file.startsWith("tests"))
      .map((file) => readFileSync(path.join(ROOT, "api/src", file), "utf8"))
      .join("\n");
    const page = readFileSync(path.join(PAGES, "reference/errors.mdx"), "utf8");
    const codes = page
      .split("\n")
      .filter((line) => line.startsWith("| `"))
      .flatMap((line) => line.split("|")[1].match(/[A-Z][A-Z_]+/g) ?? []);
    expect(codes.length).toBeGreaterThan(25);
    expect(codes.filter((code) => !source.includes(`"${code}"`))).toEqual([]);
  });
});
