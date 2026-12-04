import { existsSync } from "node:fs";
import { resolve } from "node:path";
import type { NextConfig } from "next";

const envFile = resolve(import.meta.dirname, "../.env");
if (existsSync(envFile)) process.loadEnvFile(envFile);

const config: NextConfig = {
  transpilePackages: ["@jobradar/db", "@jobradar/pipeline"],
};

export default config;
