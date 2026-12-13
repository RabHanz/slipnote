import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  reactCompiler: true,
  // OAuth metadata for MCP clients lives at /.well-known/…, served by one route.
  async rewrites() {
    return [{ source: "/.well-known/:path*", destination: "/api/oauth/well-known/:path*" }];
  },
  // The service worker is re-checked on every visit, so an update is seen at once.
  async headers() {
    return [
      {
        source: "/sw.js",
        headers: [
          { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
          { key: "Content-Security-Policy", value: "default-src 'self'; script-src 'self'" },
        ],
      },
    ];
  },
  turbopack: {
    root: process.cwd(),
  },
};

export default nextConfig;
