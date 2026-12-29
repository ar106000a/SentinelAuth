import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { SERVER_FILES } from "../../../dashboard/lib/quickstart-files";

const files = Object.entries(SERVER_FILES).filter(
  ([path]) => path !== ".env.local"
);

it.each(files)(
  "the quickstart shows %s as it is in the tested example",
  (path, code) => {
    const example = new URL(`../example/${path}`, import.meta.url);
    expect(code.trim()).toBe(readFileSync(example, "utf8").trim());
  }
);
