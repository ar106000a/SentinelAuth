// Fails the build when a page links to a page or heading that isn't there.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

const dist = path.resolve(import.meta.dirname, "../dist");
const pages = readdirSync(dist, { recursive: true }).filter((file) =>
  file.endsWith(".html")
);
const ids = new Map();
const idsOf = (file) => {
  if (!ids.has(file)) {
    const html = readFileSync(path.join(dist, file), "utf8");
    ids.set(
      file,
      new Set([...html.matchAll(/\sid="([^"]+)"/g)].map(([, id]) => id))
    );
  }
  return ids.get(file);
};

const broken = new Set();
for (const page of pages) {
  const html = readFileSync(path.join(dist, page), "utf8");
  const here = `/${page.replace(/index\.html$/, "")}`;
  for (const [, href] of html.matchAll(/<a\s[^>]*?href="([^"]+)"/g)) {
    const url = new URL(href.replaceAll("&amp;", "&"), `https://docs${here}`);
    if (url.host !== "docs") continue;
    const target = path.join(
      url.pathname.slice(1),
      url.pathname.endsWith("/") ? "index.html" : ""
    );
    const heading = decodeURIComponent(url.hash.slice(1));
    if (!existsSync(path.join(dist, target))) broken.add(`${here} → ${href}`);
    else if (
      heading &&
      target.endsWith(".html") &&
      !idsOf(target).has(heading)
    ) {
      broken.add(`${here} → ${href} (no such heading)`);
    }
  }
}

if (broken.size > 0) {
  console.error(`Broken links:\n${[...broken].join("\n")}`);
  process.exit(1);
}
console.log(`Links of ${pages.length} pages are fine.`);
