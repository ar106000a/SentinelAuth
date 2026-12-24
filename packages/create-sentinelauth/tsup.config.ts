import { defineConfig } from "tsup";

export default defineConfig({
  entry: ["src/index.ts"],
  format: ["esm"],
  target: "node20",
  clean: true,
  // One file without dependencies, so the command starts at once.
  noExternal: [/.*/],
});
