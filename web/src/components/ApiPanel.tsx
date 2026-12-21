import { useMemo, useRef, useState, type KeyboardEvent } from "react";
import { CopyButton } from "./CopyButton";

type TabId = "request" | "response" | "curl" | "fetch";

const TABS: Array<{ id: TabId; label: string }> = [
  { id: "request", label: "Request" },
  { id: "response", label: "Response" },
  { id: "curl", label: "cURL" },
  { id: "fetch", label: "fetch()" },
];

export type ApiState = "idle" | "loading" | "ok" | "error";

interface ApiPanelProps {
  requestJson: string;
  responseBody: unknown;
  state: ApiState;
  status: { code: number; ms: number } | null;
  endpointUrl: string;
  authRequired: boolean;
  apiKey: string;
  onApiKeyChange: (value: string) => void;
  hasInputErrors: boolean;
}

const STATUS_TEXT: Record<number, string> = {
  200: "200 OK",
  400: "400 Bad Request",
  401: "401 Unauthorized",
  404: "404 Not Found",
  405: "405 Method Not Allowed",
  413: "413 Payload Too Large",
  429: "429 Too Many Requests",
  500: "500 Server Error",
};

function statusLabel(
  state: ApiState,
  status: { code: number; ms: number } | null,
  hasInputErrors: boolean,
): { dot: string; text: string } {
  if (hasInputErrors) return { dot: "dot", text: "Waiting for valid inputs" };
  if (state === "loading") return { dot: "dot dot--busy", text: "Sending request…" };
  if (state === "idle" || !status) return { dot: "dot", text: "No request sent yet" };
  const label = status.code === 0 ? "Network error" : (STATUS_TEXT[status.code] ?? `${status.code} response`);
  return {
    dot: `dot ${state === "ok" ? "dot--ok" : "dot--error"}`,
    text: `${label} · ${status.ms} ms`,
  };
}

function shellQuote(value: string): string {
  return value.replace(/'/g, "'\\''");
}

export function ApiPanel({
  requestJson,
  responseBody,
  state,
  status,
  endpointUrl,
  authRequired,
  apiKey,
  onApiKeyChange,
  hasInputErrors,
}: ApiPanelProps) {
  const [tab, setTab] = useState<TabId>("request");
  const tabRefs = useRef<Record<TabId, HTMLButtonElement | null>>({
    request: null,
    response: null,
    curl: null,
    fetch: null,
  });

  const trimmedKey = apiKey.trim();

  const curl = useMemo(() => {
    const lines = [
      `curl -X POST '${endpointUrl}' \\`,
      `  -H 'Content-Type: application/json' \\`,
    ];
    if (trimmedKey) lines.push(`  -H 'x-api-key: ${shellQuote(trimmedKey)}' \\`);
    lines.push(`  -d '${shellQuote(requestJson)}'`);
    return lines.join("\n");
  }, [endpointUrl, requestJson, trimmedKey]);

  const fetchSnippet = useMemo(() => {
    const headers = ['    "Content-Type": "application/json",'];
    if (trimmedKey) headers.push(`    "x-api-key": "${trimmedKey}",`);
    return [
      "// payload built from the inputs on the left",
      `const payload = ${requestJson};`,
      "",
      `const response = await fetch("${endpointUrl}", {`,
      '  method: "POST",',
      "  headers: {",
      ...headers,
      "  },",
      "  body: JSON.stringify(payload),",
      "});",
      "",
      "if (!response.ok) throw new Error(`Pricing API: ${response.status}`);",
      "const result = await response.json();",
      "",
      "console.log(result.totals.finalTotal); // customer total",
      "console.log(result.totals.netKept);    // after Stripe fee",
      "console.log(result.taxInclusive.taxTotal); // tax backed out of the total",
    ].join("\n");
  }, [endpointUrl, requestJson, trimmedKey]);

  const content = useMemo(() => {
    switch (tab) {
      case "request":
        return requestJson || "// Enter a valid amount to build the request body";
      case "response":
        return responseBody === null || responseBody === undefined
          ? "// The live response from POST /api/v1/calculate appears here"
          : JSON.stringify(responseBody, null, 2);
      case "curl":
        return curl;
      case "fetch":
        return fetchSnippet;
    }
  }, [tab, requestJson, responseBody, curl, fetchSnippet]);

  const badge = statusLabel(state, status, hasInputErrors);

  function onTabKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
    event.preventDefault();
    const nextIndex =
      event.key === "ArrowRight"
        ? (index + 1) % TABS.length
        : (index - 1 + TABS.length) % TABS.length;
    const next = TABS[nextIndex];
    if (!next) return;
    setTab(next.id);
    tabRefs.current[next.id]?.focus();
  }

  return (
    <section className="panel api-panel" aria-labelledby="api-title">
      <div className="api-panel__head">
        <div className="api-panel__head-left">
          <h2 className="api-panel__title" id="api-title">
            API integration
          </h2>
          <span className="endpoint">POST /api/v1/calculate</span>
        </div>
        <div className="api-panel__head-right">
          <span className="status" role="status">
            <span className={badge.dot} aria-hidden="true" />
            {badge.text}
          </span>
        </div>
      </div>

      <div className="tabs">
        <div className="tabs__list" role="tablist" aria-label="API examples">
          {TABS.map((item, index) => (
            <button
              key={item.id}
              ref={(node) => {
                tabRefs.current[item.id] = node;
              }}
              type="button"
              role="tab"
              id={`tab-${item.id}`}
              aria-selected={tab === item.id}
              aria-controls="api-code"
              tabIndex={tab === item.id ? 0 : -1}
              className="tab"
              onClick={() => setTab(item.id)}
              onKeyDown={(event) => onTabKeyDown(event, index)}
            >
              {item.label}
            </button>
          ))}
        </div>
        <CopyButton
          text={content}
          label="Copy"
          copiedLabel="Copied"
          disabled={tab === "response" && responseBody == null}
        />
      </div>

      <div className="code-wrap">
        <pre
          className="code"
          id="api-code"
          role="tabpanel"
          aria-labelledby={`tab-${tab}`}
          tabIndex={0}
        >
          {content}
        </pre>
      </div>

      <div className="api-panel__foot">
        <p className="api-panel__hint">
          Live request and response for the inputs above. Only <code>amount</code> is required;
          every other field falls back to the server defaults. GET <code>/api/v1/defaults</code>{" "}
          returns the active configuration.
        </p>
        {authRequired ? (
          <label className="apikey">
            <span className="apikey__label">x-api-key</span>
            <input
              type="password"
              value={apiKey}
              onChange={(event) => onApiKeyChange(event.target.value)}
              placeholder="Required by this server"
              autoComplete="off"
              spellCheck={false}
            />
          </label>
        ) : null}
      </div>
    </section>
  );
}
