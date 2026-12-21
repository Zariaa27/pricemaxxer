import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { parseEnv, type AppConfig } from "./env-schema.js";

export type { AppConfig, PricingDefaults } from "./env-schema.js";

const here = path.dirname(fileURLToPath(import.meta.url));

// Node-only entry helper: load .env files without overriding variables that are
// already set. Works from src/ (tsx) and dist/ (built): both sit one level
// below the api/ folder. The Cloudflare Worker reads its vars directly instead.
function loadEnvFiles(): void {
  for (const file of [path.resolve(here, "../../.env"), path.resolve(process.cwd(), ".env")]) {
    dotenv.config({ path: file, override: false });
  }
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  if (env === process.env) loadEnvFiles();
  return parseEnv(env);
}
