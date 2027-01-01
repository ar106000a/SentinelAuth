import { defineConfig } from "vitest/config";

export default defineConfig({
  // packages/react brings its own React for its tests.
  resolve: { dedupe: ["react", "react-dom"] },
  test: {
    environment: "node",
    // Node 25 and later have a localStorage of their own, which would hide jsdom's.
    execArgv: ["--no-experimental-webstorage"],
  },
});
