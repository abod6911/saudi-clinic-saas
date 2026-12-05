import type { NextConfig } from "next";
import { getSecurityHeaders } from "./src/lib/security/headers";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  typedRoutes: false,
  async headers() {
    const baseSecurityHeaders = getSecurityHeaders();
    return [
      {
        source: "/(.*)",
        headers: baseSecurityHeaders.map(({ key, value }) => ({ key, value })),
      },
      {
        source: "/api/(clinics|admin)/:path*",
        headers: [
          {
            key: "Cache-Control",
            value: "no-store, no-cache, must-revalidate, private",
          },
          { key: "Pragma", value: "no-cache" },
        ],
      },
    ];
  },
};

export default nextConfig;
