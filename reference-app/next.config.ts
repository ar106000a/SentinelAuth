import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Lets the dev server accept requests from the local custom-domain setup
  // (app.sentinel.test -> this app, api.sentinel.test -> SentinelAuth API).
  allowedDevOrigins: ["app.sentinel.test"],
};

export default nextConfig;
