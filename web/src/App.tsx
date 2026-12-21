import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ApiPanel, type ApiState } from "./components/ApiPanel";
import { BreakdownCard } from "./components/BreakdownCard";
import { PricingForm } from "./components/PricingForm";
import {
  CALCULATE_PATH,
  apiBaseUrl,
  errorMessageFrom,
  fetchDefaults,
  postCalculate,
} from "./lib/api";
import {
  CURRENCY,
  FALLBACK_FORM,
  buildRequest,
  formFromDefaults,
  hasErrors,
  validateForm,
  type FormState,
} from "./lib/form";
import type { CalculateRequest, CalculationResult, DefaultsResponse } from "./lib/types";

function useDebouncedValue<T>(value: T, delayMs: number): T {
  const [debounced, setDebounced] = useState(value);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), delayMs);
    return () => window.clearTimeout(timer);
  }, [value, delayMs]);

  return debounced;
}

export default function App() {
  const [form, setForm] = useState<FormState>(FALLBACK_FORM);
  const [compare, setCompare] = useState(true);
  const [defaults, setDefaults] = useState<DefaultsResponse | null>(null);

  const [apiKey, setApiKey] = useState("");
  const [result, setResult] = useState<CalculationResult | null>(null);
  const [responseBody, setResponseBody] = useState<unknown>(null);
  const [status, setStatus] = useState<{ code: number; ms: number } | null>(null);
  const [apiError, setApiError] = useState<string | null>(null);
  const [apiState, setApiState] = useState<ApiState>("idle");

  // Once the user edits anything, late-arriving server defaults must not overwrite it.
  const touched = useRef(false);

  useEffect(() => {
    const controller = new AbortController();

    fetchDefaults(controller.signal)
      .then((loaded) => {
        setDefaults(loaded);
        if (!touched.current) setForm(formFromDefaults(loaded));
      })
      .catch(() => {
        // API unreachable: keep the built-in defaults. The calculate request
        // below will surface the connection problem in the breakdown card.
      });

    return () => controller.abort();
  }, []);

  const currency = defaults?.currency ?? CURRENCY;

  const handleChange = useCallback((patch: Partial<FormState>) => {
    touched.current = true;
    setForm((previous) => ({ ...previous, ...patch }));
  }, []);

  // Reset restores rates, step and fees; the amount and mode are the user's query, so they stay.
  const handleReset = useCallback(() => {
    touched.current = true;
    const base = defaults ? formFromDefaults(defaults) : FALLBACK_FORM;
    setForm((previous) => ({
      ...base,
      amount: previous.amount,
      mode: previous.mode,
    }));
  }, [defaults]);

  const errors = useMemo(() => validateForm(form), [form]);
  const invalid = hasErrors(errors);

  const request = useMemo(() => (invalid ? null : buildRequest(form)), [form, invalid]);
  const requestJson = useMemo(() => (request ? JSON.stringify(request, null, 2) : ""), [request]);
  const debouncedJson = useDebouncedValue(requestJson, 250);

  useEffect(() => {
    if (!debouncedJson) {
      setApiState("idle");
      setResult(null);
      setResponseBody(null);
      setStatus(null);
      setApiError(null);
      return;
    }

    let payload: CalculateRequest;
    try {
      payload = JSON.parse(debouncedJson) as CalculateRequest;
    } catch {
      return;
    }

    const controller = new AbortController();
    setApiState("loading");

    postCalculate(payload, { apiKey: apiKey.trim() || undefined, signal: controller.signal })
      .then((res) => {
        if (controller.signal.aborted) return;

        setStatus({ code: res.status, ms: res.durationMs });
        setResponseBody(res.body);

        if (res.ok) {
          setResult(res.body as CalculationResult);
          setApiError(null);
          setApiState("ok");
        } else {
          setResult(null);
          setApiError(errorMessageFrom(res.body));
          setApiState("error");
        }
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setResult(null);
        setApiState("error");
        setApiError("Unexpected error while calling the pricing API.");
      });

    return () => controller.abort();
  }, [debouncedJson, apiKey]);

  const endpointUrl = `${apiBaseUrl()}${CALCULATE_PATH}`;

  return (
    <>
      <header className="site-header">
        <div className="site-header__inner">
          <div className="brand">
            <span className="brand__mark" aria-hidden="true">
              $
            </span>
            <span className="brand__text">
              <span className="brand__name">PriceMaxxer</span>
              <span className="brand__tag">Québec CAD pricing &amp; Stripe fee API</span>
            </span>
          </div>
          <div className="header__meta">
            <span className="pill">{currency}</span>
            <span className="pill pill--mono">POST /api/v1/calculate</span>
          </div>
        </div>
      </header>

      <main className="page">
        <div className="intro">
          <h1 className="intro__title">Québec CAD pricing &amp; Stripe fee calculator</h1>
          <p className="intro__sub">
            Turn a pre-tax price into a ready-to-charge total. GST, QST, Stripe&rsquo;s percentage
            plus fixed fee and a round-up to the next step, shown line by line and backed by a
            plain JSON API.
          </p>
        </div>

        <div className="workspace">
          <PricingForm
            form={form}
            errors={errors}
            currency={currency}
            onChange={handleChange}
            onReset={handleReset}
          />
          <BreakdownCard
            result={result}
            loading={apiState === "loading"}
            error={apiError}
            hasInputErrors={invalid}
            compare={compare}
            onCompareChange={setCompare}
          />
        </div>

        <ApiPanel
          requestJson={requestJson}
          responseBody={responseBody}
          state={apiState}
          status={status}
          endpointUrl={endpointUrl}
          authRequired={defaults?.authRequired ?? false}
          apiKey={apiKey}
          onApiKeyChange={setApiKey}
          hasInputErrors={invalid}
        />

        <footer className="site-footer">
          <p>
            Rates and fees are inputs, not tax advice. Confirm them against your Stripe agreement
            and Revenu Québec obligations before billing customers.
          </p>
          <div className="site-footer__links">
            <a href="/api/health" target="_blank" rel="noreferrer">
              Health check
            </a>
            <a href="/api/v1/defaults" target="_blank" rel="noreferrer">
              API defaults
            </a>
          </div>
        </footer>
      </main>
    </>
  );
}
