import { defineConfig } from "tsup";

export default defineConfig({
  entry: ["src/index.ts", "src/express.ts", "src/fastify.ts", "src/hono.ts"],
  format: ["cjs", "esm"],
  dts: true,
  target: "es2022",
  external: ["express", "fastify", "hono"],
});
