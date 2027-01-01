import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // No page uses next/image, so its public resizing endpoint stays off.
  images: { unoptimized: true },
  // People guess /signup; the page is /register.
  async redirects() {
    return [{ source: "/signup", destination: "/register", permanent: true }];
  },
};

export default nextConfig;
