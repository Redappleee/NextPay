import type { NextConfig } from "next";

const configuredAncestors = (process.env.NEXTPAY_ALLOWED_ORIGINS || "")
  .split(/[,\s]+/)
  .map((item) => item.trim())
  .filter((item) => /^https:\/\/[^\s/]+$|^http:\/\/(localhost|127\.0\.0\.1|\[::1\]):[0-9]+$/.test(item));

const checkoutFrameAncestors = configuredAncestors.length
  ? `'self' ${configuredAncestors.join(" ")}`
  : "'self' https: http://localhost:* http://127.0.0.1:*";

const denyEmbedHeaders = [
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Content-Security-Policy", value: "frame-ancestors 'none';" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
];

const config: NextConfig = {
  reactStrictMode: true,
  serverExternalPackages: ["@electric-sql/pglite", "pg", "mongodb"],
  async headers() {
    return [
      { source: "/", headers: denyEmbedHeaders },
      { source: "/login", headers: denyEmbedHeaders },
      { source: "/demo", headers: denyEmbedHeaders },
      { source: "/admin/:path*", headers: denyEmbedHeaders },
      { source: "/api/:path*", headers: denyEmbedHeaders },
      {
        source: "/checkout/:path*",
        headers: [
          { key: "Content-Security-Policy", value: `frame-ancestors ${checkoutFrameAncestors};` },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "no-referrer" },
        ],
      },
      {
        source: "/sdk/:path*",
        headers: [
          { key: "Access-Control-Allow-Origin", value: "*" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Cache-Control", value: "public, max-age=300, stale-while-revalidate=86400" },
        ],
      },
      {
        source: "/nextpay.js",
        headers: [
          { key: "Access-Control-Allow-Origin", value: "*" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Cache-Control", value: "public, max-age=300, stale-while-revalidate=86400" },
        ],
      },
    ];
  },
};

export default config;
