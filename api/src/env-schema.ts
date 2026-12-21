import { z } from "zod";

/**
 * Platform-neutral environment parsing. Used by both entry points:
 *  - Node:    config.ts feeds process.env (after loading .env files)
 *  - Workers: worker.ts feeds the bindings/vars from wrangler.jsonc
 */

/**
 * false / "0" -> no proxy. "true" -> trust one hop (the reverse proxy in front
 * of the API). A number -> trust that many hops. Trusting exactly the hops you
 * operate keeps req.ip (and the rate limiter) from being spoofable through a
 * client-supplied X-Forwarded-For header.
 */
const trustProxy = z
  .string()
  .default("false")
  .transform((raw, ctx) => {
    const value = raw.trim().toLowerCase();
    if (value === "" || value === "false" || value === "0") return false;
    if (value === "true") return 1;
    const hops = Number(value);
    if (Number.isInteger(hops) && hops > 0) return hops;
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: "TRUST_PROXY must be false, true, or a positive hop count",
    });
    return z.NEVER;
  });

const envSchema = z.object({
  NODE_ENV: z.string().default("development"),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  /** Comma-separated list of allowed browser origins. "*" allows any origin. */
  CORS_ORIGINS: z
    .string()
    .default("http://localhost:5173,http://localhost:4173"),
  /** When set, /api/v1/calculate requires the `x-api-key` header (or a Bearer token). */
  API_KEY: z
    .string()
    .trim()
    .optional()
    .transform((value) => (value && value.length > 0 ? value : undefined)),
  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().min(1000).max(3_600_000).default(60_000),
  RATE_LIMIT_MAX: z.coerce.number().int().min(1).max(100_000).default(120),
  TRUST_PROXY: trustProxy,

  DEFAULT_CURRENCY: z
    .string()
    .trim()
    .regex(/^[A-Za-z]{3}$/, "must be a 3-letter currency code")
    .transform((value) => value.toUpperCase())
    .default("CAD"),
  DEFAULT_GST_RATE: z.coerce.number().min(0).max(100).default(5),
  DEFAULT_QST_RATE: z.coerce.number().min(0).max(100).default(9.975),
  DEFAULT_ROUND_STEP: z.coerce.number().gt(0).max(1000).default(5),
  DEFAULT_STRIPE_PERCENT_FEE: z.coerce.number().min(0).lt(100).default(2.9),
  DEFAULT_STRIPE_FIXED_FEE: z.coerce.number().min(0).max(1_000_000).default(0.3),
});

export interface PricingDefaults {
  currency: string;
  gstRate: number;
  qstRate: number;
  roundStep: number;
  stripePercentFee: number;
  stripeFixedFee: number;
}

export interface AppConfig {
  nodeEnv: string;
  port: number;
  corsOrigins: string[];
  apiKey: string | undefined;
  rateLimit: { windowMs: number; max: number };
  trustProxy: boolean | number;
  defaults: PricingDefaults;
}

function parseList(value: string): string[] {
  return value
    .split(",")
    .map((item) => item.trim().replace(/\/+$/, ""))
    .filter((item) => item.length > 0);
}

export function parseEnv(env: Record<string, unknown>): AppConfig {
  // Empty strings behave like unset variables (common with CI and dashboards).
  // CORS_ORIGINS is the exception: an explicit empty value means "no browser
  // origins allowed", which is the safe default for a same-origin deployment.
  const cleaned: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined || value === null) continue;
    if (key !== "CORS_ORIGINS" && typeof value === "string" && value.trim() === "") continue;
    cleaned[key] = value;
  }

  const parsed = envSchema.safeParse(cleaned);

  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `  - ${issue.path.join(".") || "(env)"}: ${issue.message}`)
      .join("\n");
    throw new Error(`Invalid environment configuration:\n${details}`);
  }

  const e = parsed.data;
  return {
    nodeEnv: e.NODE_ENV,
    port: e.PORT,
    corsOrigins: parseList(e.CORS_ORIGINS),
    apiKey: e.API_KEY,
    rateLimit: { windowMs: e.RATE_LIMIT_WINDOW_MS, max: e.RATE_LIMIT_MAX },
    trustProxy: e.TRUST_PROXY,
    defaults: {
      currency: e.DEFAULT_CURRENCY,
      gstRate: e.DEFAULT_GST_RATE,
      qstRate: e.DEFAULT_QST_RATE,
      roundStep: e.DEFAULT_ROUND_STEP,
      stripePercentFee: e.DEFAULT_STRIPE_PERCENT_FEE,
      stripeFixedFee: e.DEFAULT_STRIPE_FIXED_FEE,
    },
  };
}
