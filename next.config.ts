import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  async headers() {
    return [{source: "/management-preview", headers: [
      {key: "Content-Security-Policy", value: "frame-ancestors https://mgmt.ahvw.com.au; form-action 'none'; base-uri 'self'"},
      {key: "Referrer-Policy", value: "no-referrer"},
      {key: "X-Robots-Tag", value: "noindex, nofollow"},
      {key: "Cache-Control", value: "private, no-store"},
    ]}];
  },
};

export default nextConfig;
