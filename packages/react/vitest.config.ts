import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "jsdom",
    // Node 25 and later have a localStorage of their own, which would hide jsdom's.
    execArgv: ["--no-experimental-webstorage"],
  },
});
