import type { NextConfig } from "next";

const config: NextConfig = {
  poweredByHeader: false,
  devIndicators: false,
  output: "standalone",
  async redirects() {
    return [{ source: "/workspace", destination: "/dashboard", permanent: false }];
  },
  async headers() {
    return [{ source: "/:path*", headers: [
      { key: "X-Content-Type-Options", value: "nosniff" },
      { key: "Referrer-Policy", value: "no-referrer" },
      { key: "X-Frame-Options", value: "DENY" },
      { key: "Permissions-Policy", value: "camera=(self), microphone=(), geolocation=()" },
    ] }];
  },
  logging: { incomingRequests: { ignore: [/\/api\/v1\/files\//, /\/api\/v1\/auth\//, /\/reset-password\?/ ] } },
};

export default config;
