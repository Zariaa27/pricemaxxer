import { createApp } from "./app.js";
import { loadConfig } from "./config.js";
import { SERVICE_NAME, SERVICE_VERSION } from "./constants.js";

const config = loadConfig();
const app = createApp(config);

const server = app.listen(config.port, () => {
  console.log(
    `[${SERVICE_NAME}] v${SERVICE_VERSION} listening on http://localhost:${config.port} (${config.nodeEnv})`,
  );
  console.log(
    `[${SERVICE_NAME}] calculate: POST /api/v1/calculate · health: GET /api/health`,
  );
  console.log(
    `[${SERVICE_NAME}] api key: ${config.apiKey ? "required" : "off"} · cors: ${config.corsOrigins.join(", ") || "(none)"} · rate limit: ${config.rateLimit.max}/${config.rateLimit.windowMs}ms`,
  );
});

function shutdown(signal: string) {
  console.log(`[${SERVICE_NAME}] ${signal} received, shutting down.`);
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(1), 10_000).unref();
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
