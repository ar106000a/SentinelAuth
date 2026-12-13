import { defineConfig } from "tsup";

export default defineConfig({
  entry: ["src/index.ts"],
  format: ["cjs", "esm"],
  dts: { resolve: ["@sentinelauth/types"] },
  external: [
    "react",
    "react-dom",
    "@sentinelauth/sdk",
    "@sentinelauth/sdk/components",
  ],
  noExternal: ["@sentinelauth/types"],
  // Every export uses hooks or browser APIs: mark the bundle as a Client
  // Component so Next.js App Router layouts can import it directly.
  banner: { js: '"use client";' },
  clean: true,
  target: "es2020",
});
