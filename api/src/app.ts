import express, { type NextFunction, type Request, type Response } from "express";
import cors from "cors";
import type { AppConfig } from "./env-schema.js";
import { SERVICE_NAME, SERVICE_VERSION, MAX_BODY_BYTES } from "./constants.js";
import { requireApiKey } from "./auth.js";
import { calculate } from "./pricing.js";
import { createRateLimiter } from "./rate-limit.js";
import { createCalculateSchema, formatIssues } from "./schemas.js";
import {
  buildDefaultsPayload,
  buildHealthPayload,
  isOriginAllowed,
  notFoundPayload,
  RATE_LIMIT_HEADERS,
} from "./http-shared.js";

/**
 * Node/Express entry, used for local development (`npm run dev`) and any
 * Node host. In production the same API runs on Cloudflare Workers
 * (src/worker.ts), which shares pricing, validation, auth and rate limiting.
 */
export function createApp(config: AppConfig) {
  const app = express();
  const calculateSchema = createCalculateSchema(config.defaults);

  app.disable("x-powered-by");
  app.set("trust proxy", config.trustProxy);
  app.set("json spaces", 2);

  app.use((req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("X-Frame-Options", "DENY");
    next();
  });

  app.use(
    cors({
      origin(origin, callback) {
        if (!origin) return callback(null, true);
        callback(null, isOriginAllowed(origin, config.corsOrigins));
      },
      methods: ["GET", "POST", "OPTIONS"],
      allowedHeaders: ["Content-Type", "X-Api-Key", "Authorization"],
      exposedHeaders: [...RATE_LIMIT_HEADERS],
      maxAge: 86_400,
    }),
  );

  app.use(express.json({ limit: MAX_BODY_BYTES }));

  const health = (_req: Request, res: Response) => {
    res.json(buildHealthPayload("node-express", process.uptime()));
  };

  // Health endpoints stay public: no API key, no rate limit.
  app.get("/api/health", health);
  app.get("/health", health);

  const api = express.Router();
  api.use(createRateLimiter(config.rateLimit));

  // Public: lets the UI hydrate defaults and discover whether auth is required.
  api.get("/defaults", (_req: Request, res: Response) => {
    res.json(buildDefaultsPayload(config));
  });

  api.use(requireApiKey(config.apiKey));

  api.post("/calculate", (req: Request, res: Response) => {
    const parsed = calculateSchema.safeParse(req.body ?? {});

    if (!parsed.success) {
      res.status(400).json({
        error: "validation_error",
        message: "The request body is invalid.",
        details: formatIssues(parsed.error),
        timestamp: new Date().toISOString(),
      });
      return;
    }

    res.json(calculate(parsed.data));
  });

  api.all("/calculate", (_req: Request, res: Response) => {
    res.setHeader("Allow", "POST, OPTIONS");
    res.status(405).json({
      error: "method_not_allowed",
      message: "Use POST /api/v1/calculate with a JSON body.",
      timestamp: new Date().toISOString(),
    });
  });

  app.use("/api/v1", api);

  app.get("/", (_req: Request, res: Response) => {
    res.json({
      service: SERVICE_NAME,
      version: SERVICE_VERSION,
      documentation: "See README.md for request and response examples.",
      endpoints: {
        calculate: "POST /api/v1/calculate",
        defaults: "GET /api/v1/defaults",
        health: "GET /api/health",
      },
    });
  });

  app.use((req: Request, res: Response) => {
    res.status(404).json(notFoundPayload(req.method, req.path));
  });

  app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) return next(err);

    const anyErr = err as { type?: string; status?: number; message?: string };

    if (anyErr?.type === "entity.parse.failed") {
      res.status(400).json({
        error: "invalid_json",
        message: "Request body is not valid JSON.",
        timestamp: new Date().toISOString(),
      });
      return;
    }

    if (anyErr?.type === "entity.too.large") {
      res.status(413).json({
        error: "payload_too_large",
        message: "Request body must be 32kb or smaller.",
        timestamp: new Date().toISOString(),
      });
      return;
    }

    console.error("[pricemaxxer-api] unhandled error", err);
    res.status(500).json({
      error: "internal_error",
      message: "Something went wrong while calculating the price.",
      timestamp: new Date().toISOString(),
    });
  });

  return app;
}
