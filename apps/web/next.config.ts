import { existsSync } from "node:fs";
import type { NextConfig } from "next";

// One .env at the repo root serves every app; Next.js on its own only reads apps/web/.env.
// Values already in the environment win, so production config is never overridden.
const rootEnv = new URL("../../.env", import.meta.url);
if (existsSync(rootEnv)) process.loadEnvFile(rootEnv);

const config: NextConfig = {
  output: "standalone",
  transpilePackages: ["@recall/core", "@recall/db", "@recall/ai", "@recall/observability"],
  poweredByHeader: false,
};

export default config;
