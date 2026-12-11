import type { NextConfig } from "next";

// Local mode (NEXT_PUBLIC_AUTH_MODE=local): the browser calls /v1, /local and /health on this server, which
// forwards them to the local gateway, so there is no CORS. Signed S3 links are served by app/s3-local.
const LOCAL = process.env.NEXT_PUBLIC_AUTH_MODE === "local";
const LOCAL_API = process.env.LOCAL_API || "http://127.0.0.1:5001";

const nextConfig: NextConfig = {
  // Use the compiler API provided by the pinned TypeScript 5 package.
  experimental: { useTypeScriptCli: false },
  async headers() {
    return [
      {
        source: "/auth/callback",
        headers: [{ key: "Referrer-Policy", value: "no-referrer" }],
      },
    ];
  },
  async rewrites() {
    if (!LOCAL) return [];
    return ["/v1/:path*", "/local/:path*", "/health"].map((source) => ({
      source,
      destination: `${LOCAL_API}${source}`,
    }));
  },
};

export default nextConfig;
