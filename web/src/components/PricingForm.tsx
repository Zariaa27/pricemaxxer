import type { FormState, FieldErrors, NumericField } from "../lib/form";
import { AMOUNT_PRESETS } from "../lib/form";
import {
  currencySymbol,
  formatMoney,
  formatPercent,
  formatStep,
} from "../lib/format";
import { ChevronIcon } from "./Icons";

interface PricingFormProps {
  form: FormState;
  errors: FieldErrors;
  currency: string;
  onChange: (patch: Partial<FormState>) => void;
  onReset: () => void;
}

interface NumberFieldProps {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  prefix?: string;
  suffix?: string;
  hint?: string;
  error?: string;
  meta?: string;
  disabled?: boolean;
}

function NumberField({
  id,
  label,
  value,
  onChange,
  prefix,
  suffix,
  hint,
  error,
  meta,
  disabled = false,
}: NumberFieldProps) {
  const describedBy = error ? `${id}-error` : hint ? `${id}-hint` : undefined;
  const controlClass = [
    "control",
    error ? "control--invalid" : "",
    disabled ? "control--disabled" : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div className="field">
      <div className="field__top">
        <label className="field__label" htmlFor={id}>
          {label}
        </label>
        {meta ? <span className="field__meta">{meta}</span> : null}
      </div>
      <div className={controlClass}>
        {prefix ? (
          <span className="control__affix" aria-hidden="true">
            {prefix}
          </span>
        ) : null}
        <input
          id={id}
          type="text"
          inputMode="decimal"
          autoComplete="off"
          spellCheck={false}
          value={value}
          disabled={disabled}
          onChange={(event) => onChange(event.target.value)}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
        />
        {suffix ? (
          <span className="control__affix control__affix--suffix" aria-hidden="true">
            {suffix}
          </span>
        ) : null}
      </div>
      {error ? (
        <p className="field__error" id={`${id}-error`}>
          {error}
        </p>
      ) : hint ? (
        <p className="field__hint" id={`${id}-hint`}>
          {hint}
        </p>
      ) : null}
    </div>
  );
}

export function PricingForm({
  form,
  errors,
  currency,
  onChange,
  onReset,
}: PricingFormProps) {
  const symbol = currencySymbol(currency);
  const isTargetNet = form.mode === "target_net";

  const gst = Number(form.gstRate.replace(",", "."));
  const qst = Number(form.qstRate.replace(",", "."));
  const combined =
    Number.isFinite(gst) && Number.isFinite(qst) && form.gstRate.trim() !== "" && form.qstRate.trim() !== ""
      ? gst + qst
      : null;

  const stripePercent = Number(form.stripePercentFee.replace(",", "."));
  const stripeFixed = Number(form.stripeFixedFee.replace(",", "."));
  const step = Number(form.roundStep.replace(",", "."));
  const summaryPercent = Number.isFinite(stripePercent) ? `${stripePercent}%` : "—";
  const summaryFixed = Number.isFinite(stripeFixed)
    ? formatMoney(stripeFixed, currency)
    : "—";
  const summaryStep = Number.isFinite(step) && step > 0 ? formatStep(step, currency) : "—";

  function setField(field: NumericField, value: string) {
    onChange({ [field]: value } as Partial<FormState>);
  }

  return (
    <section className="panel" aria-labelledby="inputs-title">
      <div className="panel__head">
        <h2 className="panel__title" id="inputs-title">
          Pricing inputs
        </h2>
        <span className="pill pill--accent">{currency}</span>
      </div>

      <div className="panel__body">
        <div className="form">
          <div>
            <NumberField
              id="amount"
              label={isTargetNet ? "Base price (pre-tax)" : "Checkout total (tax-inclusive)"}
              value={form.amount}
              onChange={(value) => setField("amount", value)}
              prefix={symbol}
              suffix={currency}
              error={errors.amount}
              hint={
                isTargetNet
                  ? "The pre-tax amount you want to keep. Taxes, Stripe fee and round-up are built on top."
                  : "The final amount the customer pays. The pre-tax base and taxes are backed out of it."
              }
            />
            <div className="chips" style={{ marginTop: 8 }} aria-label="Quick amounts">
              {AMOUNT_PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  className="chip"
                  onClick={() => setField("amount", preset)}
                >
                  {formatMoney(Number(preset), currency)}
                </button>
              ))}
            </div>
          </div>

          <div className="field">
            <span className="field__label" id="mode-label">
              Calculation mode
            </span>
            <div className="segmented" role="group" aria-labelledby="mode-label">
              <button
                type="button"
                className="segmented__btn"
                aria-pressed={isTargetNet}
                onClick={() => onChange({ mode: "target_net" })}
              >
                Target Net Price
              </button>
              <button
                type="button"
                className="segmented__btn"
                aria-pressed={!isTargetNet}
                onClick={() => onChange({ mode: "checkout_total" })}
              >
                Checkout Total
              </button>
            </div>
            <p className="field__hint">
              {isTargetNet
                ? "Grosses up for Stripe fees, then rounds the customer total up to the next step."
                : "Divides by 1 + combined tax rate to recover the pre-tax base and the implied tax."}
            </p>
          </div>

          <div>
            <div className="grid-2">
              <NumberField
                id="gstRate"
                label="GST rate"
                value={form.gstRate}
                onChange={(value) => setField("gstRate", value)}
                suffix="%"
                error={errors.gstRate}
              />
              <NumberField
                id="qstRate"
                label="QST rate"
                value={form.qstRate}
                onChange={(value) => setField("qstRate", value)}
                suffix="%"
                error={errors.qstRate}
              />
            </div>
            <p className="field__hint" style={{ marginTop: 8 }}>
              Combined tax rate:{" "}
              <strong>{combined === null ? "—" : formatPercent(combined)}</strong>. Quebec defaults
              are 5.000% GST and 9.975% QST (14.975%).
            </p>
          </div>

          <details className="settings">
            <summary className="settings__summary">
              <span className="settings__summary-left">
                <span className="chevron">
                  <ChevronIcon />
                </span>
                Fee &amp; rounding settings
              </span>
              <span className="field__meta">
                {summaryPercent} + {summaryFixed} · step {summaryStep}
              </span>
            </summary>

            <div className="settings__body">
              <NumberField
                id="roundStep"
                label="Round-up step"
                value={form.roundStep}
                onChange={(value) => setField("roundStep", value)}
                prefix={symbol}
                meta={isTargetNet ? undefined : "not used in Checkout Total"}
                disabled={!isTargetNet}
                error={errors.roundStep}
                hint={
                  isTargetNet
                    ? `Final total is rounded up to the next multiple of ${summaryStep}. 5 gives totals ending in 0 or 5.`
                    : "Checkout Total uses the total you enter, exactly as typed."
                }
              />

              <div className="grid-2">
                <NumberField
                  id="stripePercentFee"
                  label="Stripe percent fee"
                  value={form.stripePercentFee}
                  onChange={(value) => setField("stripePercentFee", value)}
                  suffix="%"
                  error={errors.stripePercentFee}
                />
                <NumberField
                  id="stripeFixedFee"
                  label="Stripe fixed fee"
                  value={form.stripeFixedFee}
                  onChange={(value) => setField("stripeFixedFee", value)}
                  prefix={symbol}
                  error={errors.stripeFixedFee}
                />
              </div>

              <div className="settings__foot">
                <p className="field__hint">Overrides apply to this request only.</p>
                <button type="button" className="btn btn--sm" onClick={onReset}>
                  Reset to defaults
                </button>
              </div>
            </div>
          </details>
        </div>
      </div>
    </section>
  );
}
