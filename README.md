# PriceMaxxer — Québec CAD pricing & Stripe fee microservice

A standalone pricing service for Quebec (and anywhere else): add GST/QST, gross up for Stripe's
percentage + fixed fee, round the customer total up to the next step, and get a full breakdown back
as JSON. Ships with a flat-design web UI that calls the same public API.

Runs as **one Cloudflare Worker** that serves both the static UI and the JSON API from the same
origin, so there is no server to manage and nothing to configure for CORS. The same pricing engine
also runs on Node/Express for local development.

```
Browser ──► Cloudflare Worker (api/src/worker.ts)
              ├── /api/*  → JSON API (pricing, Zod validation, optional API key, rate limit)
              └── rest    → web/dist (static UI, SPA fallback)
```

| Path | What it is |
| --- | --- |
| `api/` | TypeScript API. `src/pricing.ts` (integer-cent engine), `src/schemas.ts` (Zod), `src/worker.ts` (Cloudflare Worker), `src/app.ts` (Express for local dev), `wrangler.jsonc`. |
| `web/` | Vite + React UI: live breakdown, tax comparison, copy button, live API tester. |
| `.github/workflows/deploy.yml` | CI (tests + builds) and deploy to Cloudflare on every push to `main`. |
| `.env.example` | Every setting with its default, for local development. |

## Quick start (local)

Requires Node 20+.

```bash
# terminal 1 — API on http://localhost:4000
cd api
npm install
npm run dev

# terminal 2 — UI on http://localhost:5173 (Vite proxies /api to :4000)
cd web
npm install
npm run dev
```

### Run the real Worker locally

`wrangler dev` runs the exact Cloudflare Worker (API + built UI) on <http://localhost:8787>:

```bash
cd web && npm run build
cd ../api && npm run dev:worker
```

The Worker reads its configuration from the `vars` block in `api/wrangler.jsonc`. For local secrets
(such as `API_KEY`) create `api/.dev.vars` (git-ignored):

```bash
API_KEY=local-dev-key
```

### Checks

```bash
cd api && npm test          # 42 tests: pricing math, validation, Express routes, Worker handler
cd api && npm run typecheck
cd web && npm run build     # tsc --noEmit + vite build
```

## Deploying to Cloudflare from GitHub

The included workflow runs tests and builds on every pull request, and deploys to Cloudflare on
every push to `main`.

1. **Create a Cloudflare API token.** Dashboard → *My Profile* → *API Tokens* → *Create Token* →
   template **Edit Cloudflare Workers**. Copy the token and the **Account ID** (shown on the token
   page and in *Workers & Pages*).
2. **Push this repository to GitHub** with `main` as the default branch.
3. **Add two repository secrets** (GitHub → *Settings* → *Secrets and variables* → *Actions*):
   - `CLOUDFLARE_API_TOKEN` — the token from step 1
   - `CLOUDFLARE_ACCOUNT_ID` — your Cloudflare account ID
4. **Push to `main`.** The *CI and deploy* workflow tests the code, builds `web/dist`, uploads it
   together with the Worker, and prints the deployed URL (`https://pricemaxxer.<your-subdomain>.workers.dev`).

After the first deploy:

- **API key (optional):** from `api/`, run `npx wrangler secret put API_KEY` (or Dashboard →
  Worker → *Settings* → *Variables and Secrets*). It takes effect immediately, no redeploy needed.
  `/api/v1/defaults` reports `authRequired: true` and the UI shows a key field for the API tester.
- **Custom domain:** Worker → *Settings* → *Domains & Routes* → *Add* → *Custom domain*.
- **Hard rate limits:** see [Rate limiting on Workers](#rate-limiting-on-workers).

Manual deploy from your machine (alternative to CI):

```bash
cd web && npm ci && npm run build
cd ../api && npm ci && npx wrangler login && npm run deploy
```

`wrangler.jsonc` uses `"name": "pricemaxxer"`; change it if you want a different `*.workers.dev`
name. Other configuration lives in the `vars` block (non-secret) and in the GitHub secrets above.

## Configuration

### Cloudflare Worker

| Where | Key | Default | Purpose |
| --- | --- | --- | --- |
| `wrangler.jsonc` → `vars` | `CORS_ORIGINS` | `""` (none) | Comma-separated origins allowed to call the API from another browser origin. The bundled UI is same-origin and needs none. `*` allows any. |
| `wrangler.jsonc` → `vars` | `RATE_LIMIT_WINDOW_MS` | `60000` | Rate limit window for `/api/v1/*`. |
| `wrangler.jsonc` → `vars` | `RATE_LIMIT_MAX` | `120` | Max requests per window per client IP (health checks are exempt). |
| `wrangler.jsonc` → `vars` | `DEFAULT_*` | CAD / 5 / 9.975 / 5 / 2.9 / 0.3 | Pricing defaults; every one can be overridden per request. |
| Secret | `API_KEY` | _(unset = off)_ | When set, `POST /api/v1/calculate` requires `x-api-key: <key>` (or `Authorization: Bearer <key>`). |

### Local Express server and web build

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `4000` | Express listen port. |
| `CORS_ORIGINS` | `http://localhost:5173,http://localhost:4173` | Browser origins allowed by CORS. |
| `API_KEY` | _(empty = off)_ | Same API key protection as the Worker. |
| `RATE_LIMIT_WINDOW_MS` / `RATE_LIMIT_MAX` | `60000` / `120` | Fixed-window rate limit for `/api/v1/*`. |
| `TRUST_PROXY` | `false` | Express only: `false`, `true` (= 1 hop) or a hop count. Leave `false` when the API is exposed directly. |
| `DEFAULT_CURRENCY`, `DEFAULT_GST_RATE`, `DEFAULT_QST_RATE`, `DEFAULT_ROUND_STEP`, `DEFAULT_STRIPE_PERCENT_FEE`, `DEFAULT_STRIPE_FIXED_FEE` | `CAD`, `5`, `9.975`, `5`, `2.9`, `0.3` | Pricing defaults. |
| `VITE_API_BASE_URL` | _(empty)_ | Build-time, web only. Empty = call `/api/...` on the same origin (the Worker). Set to an absolute URL to point the UI at another API origin. |
| `VITE_PROXY_TARGET` | `http://localhost:4000` | Dev/preview only: where Vite proxies `/api`. |

Express loads `./.env` from the repo root and `api/.env` without overriding variables already set
in your shell. Malformed values fail fast at startup. Worker secrets are never read from `.env`.

## API reference

Base path: `/api/v1`. All responses are JSON. The Express server and the Worker expose the same
routes and bodies.

### `POST /api/v1/calculate`

Only `amount` is required. Every other field falls back to the server defaults, and numeric strings
such as `"100"` or `"9,975"` are accepted. Unknown fields are rejected with `400` so typos do not
silently fall back to defaults.

| Field | Type | Default | Rules |
| --- | --- | --- | --- |
| `mode` | `"target_net"` \| `"checkout_total"` | `"target_net"` | — |
| `amount` | number | **required** | `≥ 0`. Base price in `target_net`, tax-inclusive total in `checkout_total`. |
| `currency` | string | `CAD` | 3-letter code, echoed back. |
| `gstRate` | number | `5` | `0–100` (percent). |
| `qstRate` | number | `9.975` | `0–100` (percent). |
| `roundStep` | number | `5` | `> 0`, `≤ 1000`. `target_net` only. |
| `stripePercentFee` | number | `2.9` | `0 ≤ x < 100` (percent). |
| `stripeFixedFee` | number | `0.30` | `≥ 0`. |

**Request**

```bash
curl -X POST https://pricemaxxer.<your-subdomain>.workers.dev/api/v1/calculate \
  -H 'Content-Type: application/json' \
  -d '{"mode":"target_net","amount":100}'
```

**Response** (`200 OK`)

```json
{
  "currency": "CAD",
  "mode": "target_net",
  "timestamp": "2026-12-21T20:54:42.632Z",
  "input": {
    "amount": 100,
    "gstRate": 5,
    "qstRate": 9.975,
    "combinedTaxRate": 14.975,
    "roundStep": 5,
    "stripePercentFee": 2.9,
    "stripeFixedFee": 0.3
  },
  "totals": {
    "subtotalWithTax": 114.98,
    "rawTotalBeforeRounding": 118.73,
    "finalTotal": 120,
    "roundingAdjustment": 1.27,
    "roundingDirection": "up",
    "stripeFee": 3.78,
    "effectiveFeeRate": 3.15,
    "netKept": 116.22,
    "netAfterTaxRemittance": 100.59
  },
  "targetBased": { "base": 100, "gst": 5, "qst": 9.98, "taxTotal": 14.98, "total": 114.98 },
  "taxInclusive": { "base": 104.37, "gst": 5.22, "qst": 10.41, "taxTotal": 15.63, "total": 120 }
}
```

| Field | Meaning |
| --- | --- |
| `totals.subtotalWithTax` | Pre-tax base plus GST and QST — what the seller must collect before Stripe. |
| `totals.rawTotalBeforeRounding` | Total after the Stripe gross-up, rounded up to the nearest cent. |
| `totals.finalTotal` | What the customer pays. In `target_net` it is an exact multiple of `roundStep`. |
| `totals.roundingAdjustment` | `finalTotal − rawTotalBeforeRounding`. |
| `totals.roundingDirection` | `"up"` or `"none"` (checkout mode and exact multiples). |
| `totals.stripeFee` | Stripe's fee actually charged on `finalTotal`: `round(finalTotal × p) + fixed`. |
| `totals.effectiveFeeRate` | `stripeFee` as a percentage of `finalTotal`. |
| `totals.netKept` | `finalTotal − stripeFee`. |
| `totals.netAfterTaxRemittance` | `netKept` minus the tax extracted from `finalTotal`. |
| `targetBased` | Taxes calculated from the pre-tax base price. |
| `taxInclusive` | Taxes backed out of the final customer total. |

**Checkout Total mode** (`{"mode":"checkout_total","amount":120}`) returns the same shape:
`taxInclusive.base` is `104.37`, `taxInclusive.taxTotal` is `15.63`, `stripeFee` `3.78`,
`netKept` `116.22`, `roundingDirection` `"none"` and `roundingAdjustment` `0`.

**Errors**

```json
{
  "error": "validation_error",
  "message": "The request body is invalid.",
  "details": [{ "path": "amount", "message": "amount cannot be negative", "code": "too_small" }],
  "timestamp": "2026-12-21T20:54:56.601Z"
}
```

| Status | `error` | When |
| --- | --- | --- |
| `400` | `validation_error` / `invalid_json` | Failed a Zod rule, unknown field, or body is not JSON. |
| `401` | `unauthorized` | `API_KEY` is configured and the header is missing or wrong. |
| `404` | `not_found` | Unknown API route. |
| `405` | `method_not_allowed` | Non-POST call to `/api/v1/calculate`. |
| `413` | `payload_too_large` | Body over 32 KB. |
| `429` | `rate_limited` | Over `RATE_LIMIT_MAX`; `Retry-After` is set. |
| `500` | `internal_error` | Unexpected failure. |

Rate-limited API responses include `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset`
headers.

### `GET /api/health`

Public, never rate limited. Also available at `GET /health`.

```json
{ "status": "ok", "service": "pricemaxxer-api", "version": "1.0.0", "runtime": "cloudflare-worker", "uptimeSeconds": 42.1, "timestamp": "..." }
```

`runtime` is `"cloudflare-worker"` on Workers and `"node-express"` on the local server.

### `GET /api/v1/defaults`

Public. Returns the active defaults, `authRequired`, rate limit settings and endpoint paths. The web
UI calls this on load so its fields match the server configuration.

## Calling it from another app

```js
const res = await fetch("https://pricemaxxer.<your-subdomain>.workers.dev/api/v1/calculate", {
  method: "POST",
  headers: {
    "Content-Type": "application/json",
    // "x-api-key": process.env.PRICEMAXXER_API_KEY, // only when API_KEY is set
  },
  body: JSON.stringify({
    mode: "target_net",
    amount: 100,
    gstRate: 5,
    qstRate: 9.975,
    roundStep: 5,
    stripePercentFee: 2.9,
    stripeFixedFee: 0.3,
  }),
});

if (!res.ok) throw new Error(`Pricing API: ${res.status}`);
const pricing = await res.json();
console.log(pricing.totals.finalTotal); // 120
```

- **Browsers on another origin:** add that page's origin to `CORS_ORIGINS` in `wrangler.jsonc` and
  redeploy.
- **Browsers on the same site:** nothing to configure — the UI is served by the same Worker.
- **Servers / edge functions:** CORS does not apply; send `x-api-key` if you enabled `API_KEY`.

## Pricing formulas

All money is computed in integer cents, so the displayed lines always add up and the final total is
an exact multiple of the step.

**Tax view from the base** — each tax rounded to the cent:

```
gst = round(base × gstRate)      qst = round(base × qstRate)      tax = gst + qst
```

**Target Net mode** (`amount` = `B`):

```
subtotal     = B + gst + qst
rawTotal     = ceil( (subtotal + fixed) / (1 − percent/100) )      // fee is covered
finalTotal   = ceil(rawTotal / step) × step                        // round UP
```

Because `finalTotal − (finalTotal × p + fixed) = subtotal`, the net kept covers the tax-inclusive
subtotal. The round-up adds a small surplus on top of it.

**Checkout Total mode** (`amount` = `T`): the total is used as entered.

```
preTaxBase = round( T / (1 + (gstRate + qstRate)/100) )
taxTotal   = T − preTaxBase                  // GST/QST split proportionally to their rates
```

**Tax-inclusive view** (both modes): `preTaxBase = round(finalTotal / (1 + combined))`,
`taxTotal = finalTotal − preTaxBase`, split proportionally. In `target_net` mode this figure is
higher than `targetBased.taxTotal` because the Stripe fee is part of the final total and is treated
as taxable.

**Stripe fee on the final total:** `stripeFee = round(finalTotal × percent/100) + fixed`.
`netKept = finalTotal − stripeFee`. `netAfterTaxRemittance = netKept − taxInclusive.taxTotal`.

## Web UI

- **Inputs:** amount (with `$50 / $100 / $250 / $1,000` presets), mode selector, GST/QST rates,
  and an expandable *Fee & rounding settings* section for the round-up step, Stripe percentage and
  fixed fee, plus *Reset to defaults*.
- **Live breakdown:** every line item, the raw pre-rounded total, rounding adjustment, the real
  Stripe fee, net kept, and a soft-blue highlighted customer total. Tabular numerals keep decimals
  aligned.
- **Compare toggle:** shows target-based taxes (from the base price) beside tax-inclusive extracted
  taxes (from the final total). On by default.
- **Copy breakdown:** copies a plain-text, column-aligned breakdown.
- **API integration panel:** tabs for the live `Request`, the live `Response` (status and latency
  included), `cURL` and `fetch()` snippets built from the current inputs. When the server requires
  an API key, an `x-api-key` field appears and is included in the snippets.

## Rate limiting on Workers

Each Worker isolate keeps its own fixed-window counter in memory. That is per edge location and
best-effort: it absorbs bursts and runaway loops from one client, but it is not a global quota.
For a hard guarantee, add a Cloudflare **Rate limiting rule** (Dashboard → your zone → *Security* →
*WAF* → *Rate limiting rules*, or the Free-plan rate limiting option) matching `/api/v1/*`, e.g.
120 requests per minute per IP. The Worker's own limiter still runs and returns `429` with
`Retry-After` when it trips.

## Notes

- The `cache-control` and security headers for the static UI live in `web/public/_headers`
  (hashed assets are cached forever; `index.html` is revalidated on every load).
- `/api/v1/calculate` is stateless and runs at the edge close to the caller. Tax rates and fees are
  inputs; this tool is not tax advice.
