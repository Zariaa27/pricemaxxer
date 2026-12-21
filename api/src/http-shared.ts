import { MAX_BODY_BYTES, SERVICE_NAME, SERVICE_VERSION } from "./constants.js";
import type { AppConfig } from "./env-schema.js";

/** Platform-neutral helpers shared by the Express app and the Workers handler. */

export const RATE_LIMIT_HEADERS = [
  "RateLimit-Limit",
  "RateLimit-Remaining",
  "RateLimit-Reset",
] as const;

export function roundTo(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

export function isOriginAllowed(origin: string, allowlist: string[]): boolean {
  if (allowlist.includes("*")) return true;
  const normalized = origin.replace(/\/+$/, "");
  return allowlist.some((allowed) => {
    if (allowed === normalized) return true;
    // Allow any port on an explicitly listed host, e.g. http://localhost
    try {
      const a = new URL(allowed);
      const b = new URL(normalized);
      return a.protocol === b.protocol && a.hostname === b.hostname;
    } catch {
      return false;
    }
  });
}

/** Length-independent, constant-time string comparison (no Node crypto needed). */
export function constantTimeEqual(a: string, b: string): boolean {
  const encoder = new TextEncoder();
  const left = encoder.encode(a);
  const right = encoder.encode(b);
  const length = Math.max(left.length, right.length);
  let diff = left.length ^ right.length;
  for (let i = 0; i < length; i += 1) {
    const x = left[i % (left.length || 1)] ?? 0;
    const y = right[i % (right.length || 1)] ?? 0;
    diff |= x ^ y;
  }
  return diff === 0;
}

/** Reads the API key from `x-api-key` or `Authorization: Bearer <key>`. */
export function extractApiKey(
  getHeader: (name: string) => string | undefined,
): string | undefined {
  const header = getHeader("x-api-key");
  if (header && header.trim().length > 0) return header.trim();

  const authorization = getHeader("authorization");
  if (authorization) {
    const match = /^Bearer\s+(.+)$/i.exec(authorization.trim());
    if (match?.[1]) return match[1].trim();
  }
  return undefined;
}

export function buildHealthPayload(runtime: string, uptimeSeconds: number) {
  return {
    status: "ok",
    service: SERVICE_NAME,
    version: SERVICE_VERSION,
    runtime,
    uptimeSeconds: roundTo(uptimeSeconds, 3),
    timestamp: new Date().toISOString(),
  };
}

export function buildDefaultsPayload(config: AppConfig) {
  const d = config.defaults;
  return {
    currency: d.currency,
    mode: "target_net" as const,
    taxRates: {
      gst: d.gstRate,
      qst: d.qstRate,
      combined: roundTo(d.gstRate + d.qstRate, 6),
    },
    roundStep: d.roundStep,
    stripeFees: { percent: d.stripePercentFee, fixed: d.stripeFixedFee },
    authRequired: Boolean(config.apiKey),
    limits: {
      rateLimit: { windowMs: config.rateLimit.windowMs, max: config.rateLimit.max },
      maxBodyBytes: MAX_BODY_BYTES,
    },
    endpoints: {
      calculate: "POST /api/v1/calculate",
      defaults: "GET /api/v1/defaults",
      health: "GET /api/health",
    },
  };
}

export function unauthorizedPayload() {
  return {
    error: "unauthorized",
    message:
      "Missing or invalid API key. Send it in the x-api-key header (or as a Bearer token).",
    timestamp: new Date().toISOString(),
  };
}

export function notFoundPayload(method: string, path: string) {
  return {
    error: "not_found",
    message: `No route matches ${method} ${path}. Try POST /api/v1/calculate.`,
    timestamp: new Date().toISOString(),
  };
}
