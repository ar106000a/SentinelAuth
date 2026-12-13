import { defineConfig } from "tsup";

export default defineConfig({
  entry: ["src/index.ts", "src/components.ts"],
  format: ["cjs", "esm"],
  // Bundle the internal types package (code and declarations) so users
  // install only @sentinelauth/sdk.
  noExternal: ["@sentinelauth/types"],
  dts: { resolve: ["@sentinelauth/types"] },
  clean: true,
  target: "es2020",
});
