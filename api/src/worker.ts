import { MAX_BODY_BYTES } from "./constants.js";
import { parseEnv, type AppConfig } from "./env-schema.js";
import {
  buildDefaultsPayload,
  buildHealthPayload,
  constantTimeEqual,
  extractApiKey,
  isOriginAllowed,
  notFoundPayload,
  unauthorizedPayload,
} from "./http-shared.js";
import { calculate } from "./pricing.js";
import {
  createFixedWindowLimiter,
  rateLimitPayload,
  type FixedWindowLimiter,
} from "./rate-limit.js";
import { createCalculateSchema, formatIssues, type CalculateSchema } from "./schemas.js";

/**
 * Cloudflare Workers entry point.
 *
 * One Worker serves both halves of the product:
 *   - /api/*  -> this handler (same routes, bodies and status codes as Express)
 *   - anything else -> static assets from ../web/dist (see wrangler.jsonc)
 *
 * Only Web-standard APIs are used here (no node:* imports), so the pricing
 * engine, Zod schema, auth and rate limiter are shared with the Express app.
 */

export interface WorkerEnv {
  API_KEY?: string;
  CORS_ORIGINS?: string;
  RATE_LIMIT_WINDOW_MS?: string;
  RATE_LIMIT_MAX?: string;
  DEFAULT_CURRENCY?: string;
  DEFAULT_GST_RATE?: string;
  DEFAULT_QST_RATE?: string;
  DEFAULT_ROUND_STEP?: string;
  DEFAULT_STRIPE_PERCENT_FEE?: string;
  DEFAULT_STRIPE_FIXED_FEE?: string;
  [key: string]: unknown;
}

const WORKER_STARTED_AT = Date.now();

/** Config keys that can change behaviour; used to cache per-isolate state. */
const CONFIG_KEYS = [
  "API_KEY",
  "CORS_ORIGINS",
  "RATE_LIMIT_WINDOW_MS",
  "RATE_LIMIT_MAX",
  "DEFAULT_CURRENCY",
  "DEFAULT_GST_RATE",
  "DEFAULT_QST_RATE",
  "DEFAULT_ROUND_STEP",
  "DEFAULT_STRIPE_PERCENT_FEE",
  "DEFAULT_STRIPE_FIXED_FEE",
] as const;

interface WorkerState {
  signature: string;
  config: AppConfig;
  schema: CalculateSchema;
  limiter: FixedWindowLimiter;
}

let cachedState: WorkerState | null = null;

/**
 * Parses and validates env vars once per isolate. In production the bindings
 * never change, but keying on the values keeps tests and `wrangler dev --var`
 * overrides correct too.
 */
function getState(env: WorkerEnv): WorkerState {
  const signature = CONFIG_KEYS.map((key) => String(env[key] ?? "")).join("\u0000");
  if (cachedState && cachedState.signature === signature) return cachedState;

  const config = parseEnv(env);
  cachedState = {
    signature,
    config,
    schema: createCalculateSchema(config.defaults),
    limiter: createFixedWindowLimiter(config.rateLimit),
  };
  return cachedState;
}

function jsonResponse(
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): Response {
  const result = new Headers();
  result.set("Content-Type", "application/json; charset=utf-8");
  result.set("X-Content-Type-Options", "nosniff");
  result.set("Referrer-Policy", "no-referrer");
  result.set("X-Frame-Options", "DENY");
  for (const [name, value] of Object.entries(headers)) result.set(name, value);

  // Two-space indentation matches the Express `json spaces` setting.
  return new Response(JSON.stringify(body, null, 2), { status, headers: result });
}

function corsHeaders(origin: string | null, config: AppConfig): Record<string, string> {
  if (origin && isOriginAllowed(origin, config.corsOrigins)) {
    return { "Access-Control-Allow-Origin": origin, Vary: "Origin" };
  }
  return {};
}

function preflightResponse(origin: string | null, config: AppConfig): Response {
  const headers = new Headers(corsHeaders(origin, config));
  if (headers.has("Access-Control-Allow-Origin")) {
    headers.set("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    headers.set("Access-Control-Allow-Headers", "Content-Type, X-Api-Key, Authorization");
    headers.set("Access-Control-Max-Age", "86400");
  }
  return new Response(null, { status: 204, headers });
}

type BodyResult =
  | { ok: true; value: unknown }
  | { ok: false; response: Response };

function payloadTooLarge(headers: Record<string, string>): Response {
  return jsonResponse(
    413,
    {
      error: "payload_too_large",
      message: "Request body must be 32kb or smaller.",
      timestamp: new Date().toISOString(),
    },
    headers,
  );
}

/**
 * Mirrors express.json(): empty or non-JSON bodies become {} and fail
 * validation, malformed JSON is a 400, oversized bodies are a 413.
 */
async function readJsonBody(request: Request, headers: Record<string, string>): Promise<BodyResult> {
  const declared = Number(request.headers.get("content-length") ?? "");
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
    return { ok: false, response: payloadTooLarge(headers) };
  }

  const text = await request.text();
  if (new TextEncoder().encode(text).byteLength > MAX_BODY_BYTES) {
    return { ok: false, response: payloadTooLarge(headers) };
  }

  if (text.trim() === "") return { ok: true, value: {} };

  const contentType = (request.headers.get("content-type") ?? "").toLowerCase();
  if (!contentType.includes("json")) return { ok: true, value: {} };

  try {
    return { ok: true, value: JSON.parse(text) as unknown };
  } catch {
    return {
      ok: false,
      response: jsonResponse(
        400,
        {
          error: "invalid_json",
          message: "Request body is not valid JSON.",
          timestamp: new Date().toISOString(),
        },
        headers,
      ),
    };
  }
}

async function handleRequest(request: Request, env: WorkerEnv): Promise<Response> {
  const state = getState(env);
  const { config } = state;
  const { pathname: path } = new URL(request.url);
  const method = request.method.toUpperCase();
  const origin = request.headers.get("origin");
  const cors = corsHeaders(origin, config);
  const isApi = path === "/api" || path.startsWith("/api/");

  // Health: public, never rate limited, on both /api/health and /health.
  if (path === "/api/health" || path === "/health") {
    if (method === "GET") {
      return jsonResponse(
        200,
        buildHealthPayload("cloudflare-worker", (Date.now() - WORKER_STARTED_AT) / 1000),
        cors,
      );
    }
    return jsonResponse(404, notFoundPayload(method, path), cors);
  }

  if (method === "OPTIONS" && isApi) return preflightResponse(origin, config);
  if (!isApi) return jsonResponse(404, notFoundPayload(method, path), cors);
  if (!path.startsWith("/api/v1/")) return jsonResponse(404, notFoundPayload(method, path), cors);

  // 1. Rate limit every /api/v1/* request, before auth (same as Express).
  //    Cloudflare always sets CF-Connecting-IP, so it cannot be spoofed.
  const clientIp = request.headers.get("cf-connecting-ip")?.trim() || "unknown";
  const decision = state.limiter.hit(clientIp);
  const headers: Record<string, string> = {
    ...cors,
    "RateLimit-Limit": String(decision.limit),
    "RateLimit-Remaining": String(decision.remaining),
    "RateLimit-Reset": String(decision.resetSeconds),
  };

  if (!decision.allowed) {
    return jsonResponse(429, rateLimitPayload(decision.retryAfterSeconds), {
      ...headers,
      "Retry-After": String(decision.retryAfterSeconds),
    });
  }

  // 2. Public: lets the UI hydrate defaults and discover whether auth is required.
  if (path === "/api/v1/defaults" && method === "GET") {
    return jsonResponse(200, buildDefaultsPayload(config), headers);
  }

  // 3. Optional API key.
  if (config.apiKey) {
    const provided = extractApiKey((name) => request.headers.get(name) ?? undefined);
    if (!provided || !constantTimeEqual(provided, config.apiKey)) {
      return jsonResponse(401, unauthorizedPayload(), headers);
    }
  }

  // 4. Calculation.
  if (path === "/api/v1/calculate") {
    if (method !== "POST") {
      return jsonResponse(
        405,
        {
          error: "method_not_allowed",
          message: "Use POST /api/v1/calculate with a JSON body.",
          timestamp: new Date().toISOString(),
        },
        { ...headers, Allow: "POST, OPTIONS" },
      );
    }

    const body = await readJsonBody(request, headers);
    if (!body.ok) return body.response;

    const parsed = state.schema.safeParse(body.value);
    if (!parsed.success) {
      return jsonResponse(
        400,
        {
          error: "validation_error",
          message: "The request body is invalid.",
          details: formatIssues(parsed.error),
          timestamp: new Date().toISOString(),
        },
        headers,
      );
    }

    return jsonResponse(200, calculate(parsed.data), headers);
  }

  return jsonResponse(404, notFoundPayload(method, path), headers);
}

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    try {
      return await handleRequest(request, env);
    } catch (error) {
      console.error("[pricemaxxer-api] unhandled error", error);
      return jsonResponse(500, {
        error: "internal_error",
        message: "Something went wrong while calculating the price.",
        timestamp: new Date().toISOString(),
      });
    }
  },
};
