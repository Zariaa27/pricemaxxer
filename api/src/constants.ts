export const SERVICE_NAME = "pricemaxxer-api";

/** Keep in sync with package.json. No fs access so Workers can import this module. */
export const SERVICE_VERSION = "1.0.0";

/** Maximum accepted request body size in bytes. */
export const MAX_BODY_BYTES = 32 * 1024;
