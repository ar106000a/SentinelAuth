import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // No page uses next/image, so its public resizing endpoint stays off.
  images: { unoptimized: true },
};

export default nextConfig;
