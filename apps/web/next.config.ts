import type { NextConfig } from "next";

const config: NextConfig = {
  output: "standalone",
  transpilePackages: ["@recall/core", "@recall/db", "@recall/ai", "@recall/observability"],
  poweredByHeader: false,
};

export default config;
