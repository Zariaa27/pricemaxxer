import type { CalculateRequest, DefaultsResponse, Mode } from "./types";

export interface FormState {
  mode: Mode;
  amount: string;
  gstRate: string;
  qstRate: string;
  roundStep: string;
  stripePercentFee: string;
  stripeFixedFee: string;
}

export type NumericField = Exclude<keyof FormState, "mode">;

export type FieldErrors = Partial<Record<NumericField, string>>;

export const CURRENCY = "CAD";

export const FALLBACK_FORM: FormState = {
  mode: "target_net",
  amount: "100",
  gstRate: "5",
  qstRate: "9.975",
  roundStep: "5",
  stripePercentFee: "2.9",
  stripeFixedFee: "0.30",
};

export const AMOUNT_PRESETS = ["50", "100", "250", "1000"];

/** Strict decimal parser: accepts "9.975", "9,975", ".5", "100". */
export function parseNumber(raw: string): number | null {
  const trimmed = raw.trim().replace(",", ".");
  if (trimmed === "") return null;
  if (!/^[+-]?(\d+\.?\d*|\.\d+)$/.test(trimmed)) return null;
  const value = Number(trimmed);
  return Number.isFinite(value) ? value : null;
}

function checkNumber(
  raw: string,
  label: string,
): { value: number } | { error: string } {
  if (raw.trim() === "") return { error: `Enter ${label}.` };
  const value = parseNumber(raw);
  if (value === null) return { error: "Enter a valid number." };
  return { value };
}

export function validateForm(form: FormState): FieldErrors {
  const errors: FieldErrors = {};

  const amount = checkNumber(form.amount, "an amount");
  if ("error" in amount) errors.amount = amount.error;
  else if (amount.value < 0) errors.amount = "Amount cannot be negative.";
  else if (amount.value > 100_000_000) errors.amount = "Amount must be at most 100,000,000.";

  const gst = checkNumber(form.gstRate, "a GST rate");
  if ("error" in gst) errors.gstRate = gst.error;
  else if (gst.value < 0) errors.gstRate = "GST rate cannot be negative.";
  else if (gst.value > 100) errors.gstRate = "GST rate must be at most 100%.";

  const qst = checkNumber(form.qstRate, "a QST rate");
  if ("error" in qst) errors.qstRate = qst.error;
  else if (qst.value < 0) errors.qstRate = "QST rate cannot be negative.";
  else if (qst.value > 100) errors.qstRate = "QST rate must be at most 100%.";

  const step = checkNumber(form.roundStep, "a round-up step");
  if ("error" in step) errors.roundStep = step.error;
  else if (step.value <= 0) errors.roundStep = "Step must be greater than 0.";
  else if (step.value > 1000) errors.roundStep = "Step must be at most 1,000.";

  const stripePercent = checkNumber(form.stripePercentFee, "a Stripe percentage");
  if ("error" in stripePercent) errors.stripePercentFee = stripePercent.error;
  else if (stripePercent.value < 0) errors.stripePercentFee = "Percentage cannot be negative.";
  else if (stripePercent.value >= 100) errors.stripePercentFee = "Percentage must be below 100%.";

  const stripeFixed = checkNumber(form.stripeFixedFee, "a fixed fee");
  if ("error" in stripeFixed) errors.stripeFixedFee = stripeFixed.error;
  else if (stripeFixed.value < 0) errors.stripeFixedFee = "Fixed fee cannot be negative.";
  else if (stripeFixed.value > 1_000_000) errors.stripeFixedFee = "Fixed fee is too large.";

  return errors;
}

export function hasErrors(errors: FieldErrors): boolean {
  return Object.values(errors).some((message) => typeof message === "string");
}

/** Builds the JSON body sent to POST /api/v1/calculate. Only call when valid. */
export function buildRequest(form: FormState): CalculateRequest {
  return {
    mode: form.mode,
    amount: parseNumber(form.amount) ?? 0,
    currency: CURRENCY,
    gstRate: parseNumber(form.gstRate) ?? 0,
    qstRate: parseNumber(form.qstRate) ?? 0,
    roundStep: parseNumber(form.roundStep) ?? 1,
    stripePercentFee: parseNumber(form.stripePercentFee) ?? 0,
    stripeFixedFee: parseNumber(form.stripeFixedFee) ?? 0,
  };
}

export function formFromDefaults(defaults: DefaultsResponse): FormState {
  return {
    mode: defaults.mode,
    amount: FALLBACK_FORM.amount,
    gstRate: String(defaults.taxRates.gst),
    qstRate: String(defaults.taxRates.qst),
    roundStep: String(defaults.roundStep),
    stripePercentFee: String(defaults.stripeFees.percent),
    stripeFixedFee: defaults.stripeFees.fixed.toFixed(2),
  };
}
