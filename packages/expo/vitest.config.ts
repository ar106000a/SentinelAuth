import { defineConfig } from "vitest/config";

export default defineConfig({
  // The screens are tested as web pages: React Native itself needs a phone.
  resolve: {
    alias: {
      "react-native": "react-native-web",
      // For the example, which has no packages of its own here.
      "@sentinelauth/expo": new URL("./src/index.ts", import.meta.url).pathname,
      "react-native-safe-area-context": new URL(
        "./src/testing/safe-area.ts",
        import.meta.url
      ).pathname,
    },
    dedupe: ["react", "react-dom"],
  },
  test: {
    environment: "jsdom",
    setupFiles: ["src/testing/setup.ts"],
    // Node 25 and later have a localStorage of their own, which would hide jsdom's.
    execArgv: ["--no-experimental-webstorage"],
  },
});
