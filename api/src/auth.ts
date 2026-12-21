import type { NextFunction, Request, Response } from "express";
import { constantTimeEqual, extractApiKey, unauthorizedPayload } from "./http-shared.js";

/**
 * Optional API key protection for the Express server. Disabled entirely when
 * API_KEY is not set. The Workers entry applies the same rules via the shared
 * helpers in http-shared.ts.
 */
export function requireApiKey(apiKey: string | undefined) {
  return function apiKeyGuard(req: Request, res: Response, next: NextFunction) {
    if (!apiKey) return next();

    const provided = extractApiKey((name) => req.header(name));
    if (provided && constantTimeEqual(provided, apiKey)) return next();

    res.status(401).json(unauthorizedPayload());
  };
}
