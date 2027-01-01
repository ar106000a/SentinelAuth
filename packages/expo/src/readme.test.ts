// @vitest-environment node
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const read = (path: string) =>
  readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

it("shows App.tsx as it is in the tested example", () => {
  expect(read("README.md")).toContain(
    `// App.tsx\n${read("example/App.tsx").trim()}\n\`\`\``
  );
});
