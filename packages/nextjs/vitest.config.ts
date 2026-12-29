import { defineConfig } from "vitest/config";

export default defineConfig({
  // packages/react brings its own React for its tests.
  resolve: { dedupe: ["react", "react-dom"] },
  test: { environment: "node" },
});
