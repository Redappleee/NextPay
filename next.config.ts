import type { NextConfig } from "next";
const config: NextConfig = { reactStrictMode: true, serverExternalPackages: ["@electric-sql/pglite", "pg", "mongodb"] };
export default config;
