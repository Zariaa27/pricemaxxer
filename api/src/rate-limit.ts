import type { NextFunction, Request, Response } from "express";

export interface RateLimitOptions {
  windowMs: number;
  max: number;
}

export interface RateLimitDecision {
  allowed: boolean;
  limit: number;
  remaining: number;
  resetSeconds: number;
  /** 0 while the request is allowed. */
  retryAfterSeconds: number;
}

export interface FixedWindowLimiter {
  hit(key: string, now?: number): RateLimitDecision;
  reset(): void;
}

interface Bucket {
  count: number;
  resetAt: number;
}

/**
 * Fixed-window counter, pure JavaScript so both runtimes can share it.
 *  - Express (Node): one shared map for the process.
 *  - Cloudflare Workers: one map per isolate, i.e. best-effort per edge
 *    location. Layer Cloudflare's native rate limiting rules on top if you
 *    need a global guarantee.
 */
export function createFixedWindowLimiter({ windowMs, max }: RateLimitOptions): FixedWindowLimiter {
  const buckets = new Map<string, Bucket>();

  function sweepExpired(now: number) {
    for (const [key, bucket] of buckets) {
      if (bucket.resetAt <= now) buckets.delete(key);
    }
  }

  return {
    hit(key, now = Date.now()) {
      // Opportunistic cleanup keeps memory bounded without timers.
      if (buckets.size > 10_000) sweepExpired(now);

      let bucket = buckets.get(key);
      if (!bucket || bucket.resetAt <= now) {
        bucket = { count: 0, resetAt: now + windowMs };
        buckets.set(key, bucket);
      }

      bucket.count += 1;
      const resetSeconds = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
      const allowed = bucket.count <= max;

      return {
        allowed,
        limit: max,
        remaining: Math.max(0, max - bucket.count),
        resetSeconds,
        retryAfterSeconds: allowed ? 0 : resetSeconds,
      };
    },
    reset() {
      buckets.clear();
    },
  };
}

export function rateLimitPayload(retryAfterSeconds: number) {
  return {
    error: "rate_limited",
    message: `Too many requests. Try again in ${retryAfterSeconds} second(s).`,
    retryAfterSeconds,
    timestamp: new Date().toISOString(),
  };
}

/** Express middleware wrapper around the shared limiter. */
export function createRateLimiter(options: RateLimitOptions) {
  const limiter = createFixedWindowLimiter(options);

  return function rateLimiter(req: Request, res: Response, next: NextFunction) {
    const key = req.ip ?? req.socket.remoteAddress ?? "unknown";
    const decision = limiter.hit(key);

    res.setHeader("RateLimit-Limit", String(decision.limit));
    res.setHeader("RateLimit-Remaining", String(decision.remaining));
    res.setHeader("RateLimit-Reset", String(decision.resetSeconds));

    if (!decision.allowed) {
      res.setHeader("Retry-After", String(decision.retryAfterSeconds));
      res.status(429).json(rateLimitPayload(decision.retryAfterSeconds));
      return;
    }

    next();
  };
}
