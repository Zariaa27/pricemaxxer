import type {
  ApiErrorBody,
  CalculateRequest,
  DefaultsResponse,
} from "./types";

const configuredBase = (import.meta.env.VITE_API_BASE_URL ?? "").trim();
const API_BASE = configuredBase.replace(/\/+$/, "");

export const CALCULATE_PATH = "/api/v1/calculate";
export const DEFAULTS_PATH = "/api/v1/defaults";
export const HEALTH_PATH = "/api/health";

/** Absolute URL used in snippets. Relative in the browser, explicit in dev. */
export function apiBaseUrl(): string {
  if (API_BASE) return API_BASE;
  if (import.meta.env.DEV) return "http://localhost:4000";
  return typeof window === "undefined" ? "" : window.location.origin;
}

/** URL used by the app itself (relative: Vite proxies it in dev, the Worker serves it in production). */
function requestUrl(path: string): string {
  return `${API_BASE}${path}`;
}

export interface ApiResult {
  ok: boolean;
  status: number;
  statusText: string;
  body: unknown;
  durationMs: number;
}

export async function fetchDefaults(signal?: AbortSignal): Promise<DefaultsResponse> {
  const res = await fetch(requestUrl(DEFAULTS_PATH), {
    method: "GET",
    headers: { Accept: "application/json" },
    signal,
  });

  if (!res.ok) {
    throw new Error(`Defaults request failed with ${res.status}`);
  }

  return (await res.json()) as DefaultsResponse;
}

export async function postCalculate(
  payload: CalculateRequest,
  options: { apiKey?: string; signal?: AbortSignal } = {},
): Promise<ApiResult> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "application/json",
  };

  if (options.apiKey) headers["x-api-key"] = options.apiKey;

  const started = performance.now();

  try {
    const res = await fetch(requestUrl(CALCULATE_PATH), {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
      signal: options.signal,
    });

    const durationMs = Math.round(performance.now() - started);
    let body: unknown = null;

    try {
      body = await res.json();
    } catch {
      body = { error: "invalid_response", message: "Response was not JSON." };
    }

    return {
      ok: res.ok,
      status: res.status,
      statusText: res.statusText,
      body,
      durationMs,
    };
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      throw error;
    }

    const durationMs = Math.round(performance.now() - started);
    return {
      ok: false,
      status: 0,
      statusText: "Network error",
      body: {
        error: "network_error",
        message:
          "Could not reach the pricing API. Start it on port 4000 (npm run dev in /api) and try again.",
      } satisfies ApiErrorBody,
      durationMs,
    };
  }
}

export function errorMessageFrom(body: unknown): string {
  if (body && typeof body === "object") {
    const candidate = body as Partial<ApiErrorBody>;
    if (typeof candidate.message === "string" && candidate.message.length > 0) {
      if (Array.isArray(candidate.details) && candidate.details.length > 0) {
        return `${candidate.message} ${candidate.details
          .map((detail) => `${detail.path}: ${detail.message}`)
          .join(" · ")}`;
      }
      return candidate.message;
    }
  }
  return "The API rejected the request.";
}
