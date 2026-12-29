import { defineConfig, type Options } from "tsup";

const shared: Options = {
  format: ["cjs", "esm"],
  dts: true,
  target: "es2022",
  external: ["next", "react", "@sentinelauth/react"],
};

export default defineConfig([
  { ...shared, entry: ["src/index.ts"] },
  {
    ...shared,
    entry: ["src/client.tsx"],
    banner: { js: '"use client";' },
  },
]);
