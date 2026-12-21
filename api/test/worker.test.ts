import assert from "node:assert/strict";
import { describe, it } from "node:test";
import worker from "../src/worker.js";

/**
 * Exercises the Cloudflare Workers fetch handler directly. It only uses Web
 * standard APIs, so Node can run it without Wrangler or workerd.
 */

const BASE = "https://pricemaxxer.example";

function call(path: string, init: RequestInit = {}, env: Record<string, unknown> = {}) {
  return worker.fetch(new Request(`${BASE}${path}`, init), env);
}

function post(
  body: unknown,
  env: Record<string, unknown> = {},
  headers: Record<string, string> = {},
) {
  return call(
    "/api/v1/calculate",
    {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: typeof body === "string" ? body : JSON.stringify(body),
    },
    env,
  );
}

describe("worker: core routes", () => {
  it("reports health on /api/health and /health without auth", async () => {
    for (const path of ["/api/health", "/health"]) {
      const res = await call(path, {}, { API_KEY: "secret" });
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.status, "ok");
      assert.equal(body.runtime, "cloudflare-worker");
      assert.equal(body.service, "pricemaxxer-api");
    }
  });

  it("serves public defaults and reports whether auth is required", async () => {
    const res = await call("/api/v1/defaults", {}, { API_KEY: "secret" });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.currency, "CAD");
    assert.equal(body.taxRates.combined, 14.975);
    assert.equal(body.authRequired, true);
    assert.equal(body.endpoints.calculate, "POST /api/v1/calculate");
  });

  it("calculates with Quebec defaults", async () => {
    const res = await post({ amount: 100 });
    assert.equal(res.status, 200);
    assert.match(res.headers.get("content-type") ?? "", /application\/json/);
    assert.equal(res.headers.get("x-content-type-options"), "nosniff");

    const body = await res.json();
    assert.equal(body.currency, "CAD");
    assert.equal(body.mode, "target_net");
    assert.equal(body.totals.finalTotal, 120);
    assert.equal(body.totals.stripeFee, 3.78);
    assert.equal(body.totals.netKept, 116.22);
    assert.equal(body.taxInclusive.taxTotal, 15.63);
    assert.equal(body.targetBased.taxTotal, 14.98);
  });

  it("matches the Express engine in checkout_total mode", async () => {
    const res = await post({ mode: "checkout_total", amount: 120, roundStep: 5 });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.taxInclusive.base, 104.37);
    assert.equal(body.taxInclusive.taxTotal, 15.63);
    assert.equal(body.totals.roundingDirection, "none");
    assert.equal(body.totals.netKept, 116.22);
  });
});

describe("worker: validation and errors", () => {
  it("returns 400 with field details for negative input", async () => {
    const res = await post({ amount: -5 });
    assert.equal(res.status, 400);
    const body = await res.json();
    assert.equal(body.error, "validation_error");
    assert.deepEqual(
      body.details.map((d: { path: string; message: string }) => [d.path, d.message]),
      [["amount", "amount cannot be negative"]],
    );
  });

  it("rejects unknown fields", async () => {
    const res = await post({ amount: 10, gstPercent: 5 });
    assert.equal(res.status, 400);
    const body = await res.json();
    assert.equal(body.details[0].code, "unrecognized_keys");
  });

  it("accepts numeric strings like the Express schema", async () => {
    const res = await post({ amount: "120.50", qstRate: "9,975" });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.input.amount, 120.5);
    assert.equal(body.input.qstRate, 9.975);
  });

  it("rejects malformed JSON with 400 invalid_json", async () => {
    const res = await post("{ not json");
    assert.equal(res.status, 400);
    assert.equal((await res.json()).error, "invalid_json");
  });

  it("treats a missing or non-JSON body as empty", async () => {
    const empty = await post("");
    assert.equal(empty.status, 400);
    assert.equal((await empty.json()).details[0].message, "amount is required");

    const plain = await call("/api/v1/calculate", {
      method: "POST",
      headers: { "Content-Type": "text/plain" },
      body: '{"amount": 10}',
    });
    assert.equal(plain.status, 400);
    assert.equal((await plain.json()).error, "validation_error");
  });

  it("returns 405 for non-POST on calculate", async () => {
    const res = await call("/api/v1/calculate");
    assert.equal(res.status, 405);
    assert.equal(res.headers.get("allow"), "POST, OPTIONS");
    assert.equal((await res.json()).error, "method_not_allowed");
  });

  it("returns 404 JSON for unknown API and non-API routes", async () => {
    const apiMiss = await call("/api/v1/nope");
    assert.equal(apiMiss.status, 404);
    assert.equal((await apiMiss.json()).error, "not_found");

    const pageMiss = await call("/some/page");
    assert.equal(pageMiss.status, 404);
    assert.equal((await pageMiss.json()).error, "not_found");
  });

  it("rejects oversized bodies with 413", async () => {
    const res = await post({ amount: 10, padding: "x".repeat(40 * 1024) });
    assert.equal(res.status, 413);
    assert.equal((await res.json()).error, "payload_too_large");
  });
});

describe("worker: API key", () => {
  const env = { API_KEY: "s3cret-key" };

  it("rejects a missing or wrong key with 401", async () => {
    const missing = await post({ amount: 10 }, env);
    assert.equal(missing.status, 401);
    assert.equal((await missing.json()).error, "unauthorized");

    const wrong = await post({ amount: 10 }, env, { "x-api-key": "nope" });
    assert.equal(wrong.status, 401);
  });

  it("accepts the key in x-api-key or as a Bearer token", async () => {
    const header = await post({ amount: 10 }, env, { "x-api-key": "s3cret-key" });
    assert.equal(header.status, 200);

    const bearer = await post({ amount: 10 }, env, { Authorization: "Bearer s3cret-key" });
    assert.equal(bearer.status, 200);
  });

  it("leaves health and defaults public", async () => {
    assert.equal((await call("/api/health", {}, env)).status, 200);
    assert.equal((await call("/api/v1/defaults", {}, env)).status, 200);
  });
});

describe("worker: CORS", () => {
  const env = { CORS_ORIGINS: "https://shop.example, https://admin.example/" };

  it("echoes an allowlisted origin", async () => {
    const res = await post({ amount: 100 }, env, { Origin: "https://shop.example" });
    assert.equal(res.headers.get("access-control-allow-origin"), "https://shop.example");
    assert.equal(res.headers.get("vary"), "Origin");
  });

  it("normalises a trailing slash in the allowlist", async () => {
    const res = await post({ amount: 100 }, env, { Origin: "https://admin.example" });
    assert.equal(res.headers.get("access-control-allow-origin"), "https://admin.example");
  });

  it("omits CORS headers for other origins but still serves the request", async () => {
    const res = await post({ amount: 100 }, env, { Origin: "https://evil.example" });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("access-control-allow-origin"), null);
  });

  it("answers preflight requests with 204 and the allowlist headers", async () => {
    const allowed = await call(
      "/api/v1/calculate",
      { method: "OPTIONS", headers: { Origin: "https://shop.example" } },
      env,
    );
    assert.equal(allowed.status, 204);
    assert.equal(allowed.headers.get("access-control-allow-origin"), "https://shop.example");
    assert.match(allowed.headers.get("access-control-allow-methods") ?? "", /POST/);
    assert.match(allowed.headers.get("access-control-allow-headers") ?? "", /X-Api-Key/i);

    const denied = await call(
      "/api/v1/calculate",
      { method: "OPTIONS", headers: { Origin: "https://evil.example" } },
      env,
    );
    assert.equal(denied.status, 204);
    assert.equal(denied.headers.get("access-control-allow-origin"), null);
  });
});

describe("worker: rate limiting", () => {
  it("returns 429 with RateLimit headers after the limit is reached", async () => {
    const env = { RATE_LIMIT_MAX: "2", RATE_LIMIT_WINDOW_MS: "60000" };
    const ip = { "CF-Connecting-IP": "203.0.113.9" };

    const first = await post({ amount: 100 }, env, ip);
    assert.equal(first.status, 200);
    assert.equal(first.headers.get("ratelimit-limit"), "2");
    assert.equal(first.headers.get("ratelimit-remaining"), "1");

    const second = await post({ amount: 100 }, env, ip);
    assert.equal(second.status, 200);
    assert.equal(second.headers.get("ratelimit-remaining"), "0");

    const third = await post({ amount: 100 }, env, ip);
    assert.equal(third.status, 429);
    assert.equal((await third.json()).error, "rate_limited");
    assert.ok(Number(third.headers.get("retry-after")) >= 1);

    // A different client is unaffected.
    const other = await post({ amount: 100 }, env, { "CF-Connecting-IP": "203.0.113.10" });
    assert.equal(other.status, 200);

    // Health checks never count against the limit.
    const health = await call("/api/health", {}, env);
    assert.equal(health.status, 200);
  });
});
