import {
  formatMoney,
  formatPercent,
  formatStep,
  formatTimestamp,
} from "./format";
import type { CalculationResult } from "./types";

export interface BreakdownRow {
  label: string;
  value: number;
  note?: string;
  kind?: "normal" | "muted" | "sum";
  rule?: boolean;
}

export interface ComparisonRow {
  label: string;
  fromBase: number;
  fromTotal: number;
}

export function modeLabel(mode: CalculationResult["mode"]): string {
  return mode === "target_net" ? "Target net price" : "Checkout total";
}

function formatMultiplier(combinedPercent: number): string {
  const multiplier = 1 + combinedPercent / 100;
  return multiplier.toLocaleString("en-CA", { maximumFractionDigits: 5 });
}

/**
 * Rows above the highlighted total. In target_net mode they build up to the
 * grossed-up total; in checkout_total mode they break the total down.
 */
export function buildRows(result: CalculationResult): BreakdownRow[] {
  const { input, totals, targetBased, taxInclusive } = result;

  if (result.mode === "target_net") {
    return [
      { label: "Base price", value: targetBased.base, note: "pre-tax target" },
      { label: "GST", value: targetBased.gst, note: formatPercent(input.gstRate) },
      { label: "QST", value: targetBased.qst, note: formatPercent(input.qstRate) },
      { label: "Subtotal with tax", value: targetBased.total, kind: "sum", rule: true },
      {
        label: "Grossed up for Stripe",
        value: totals.rawTotalBeforeRounding,
        kind: "muted",
        note: `recovers ${formatPercent(input.stripePercentFee)} + ${formatMoney(input.stripeFixedFee, result.currency)} on the total`,
      },
      {
        label: `Round up to next ${formatStep(input.roundStep, result.currency)}`,
        value: totals.roundingAdjustment,
        kind: "muted",
        note:
          totals.roundingDirection === "up"
            ? "rounding adjustment"
            : "already on a step boundary",
      },
    ];
  }

  return [
    {
      label: "Pre-tax base",
      value: taxInclusive.base,
      note: `total ÷ ${formatMultiplier(input.combinedTaxRate)}`,
    },
    { label: "GST", value: taxInclusive.gst, note: formatPercent(input.gstRate) },
    { label: "QST", value: taxInclusive.qst, note: formatPercent(input.qstRate) },
    { label: "Tax included", value: taxInclusive.taxTotal, kind: "sum", rule: true },
    {
      label: "Stripe fee",
      value: totals.stripeFee,
      note: `${formatPercent(input.stripePercentFee)} + ${formatMoney(input.stripeFixedFee, result.currency)} on the total`,
    },
  ];
}

export function buildComparison(result: CalculationResult): ComparisonRow[] {
  return [
    { label: "Pre-tax base", fromBase: result.targetBased.base, fromTotal: result.taxInclusive.base },
    { label: "GST", fromBase: result.targetBased.gst, fromTotal: result.taxInclusive.gst },
    { label: "QST", fromBase: result.targetBased.qst, fromTotal: result.taxInclusive.qst },
    { label: "Tax total", fromBase: result.targetBased.taxTotal, fromTotal: result.taxInclusive.taxTotal },
  ];
}

export function totalNote(result: CalculationResult): string {
  const currency = result.currency;
  if (result.mode === "checkout_total") {
    return "tax-inclusive, as entered";
  }
  if (result.totals.roundingDirection === "up") {
    return `rounded up from ${formatMoney(result.totals.rawTotalBeforeRounding, currency)}`;
  }
  return "no rounding adjustment needed";
}

/** Plain-text version used by the copy button. Columns are sized to the content. */
export function breakdownToText(result: CalculationResult): string {
  const currency = result.currency;

  const pairs: Array<[label: string, value: string]> = buildRows(result).map((row) => [
    row.note ? `${row.label} (${row.note})` : row.label,
    formatMoney(row.value, currency),
  ]);

  pairs.push(["Customer total", formatMoney(result.totals.finalTotal, currency)]);
  pairs.push([
    `Stripe fee (${formatPercent(result.input.stripePercentFee)} + ${formatMoney(result.input.stripeFixedFee, currency)})`,
    `-${formatMoney(result.totals.stripeFee, currency)}`,
  ]);
  pairs.push(["Net kept", formatMoney(result.totals.netKept, currency)]);

  const labelWidth = Math.max(...pairs.map(([label]) => label.length), 24);
  const lines: string[] = [
    `Québec ${currency} pricing breakdown`,
    `Mode: ${modeLabel(result.mode)} · Currency: ${currency}`,
    "",
    ...pairs.map(([label, value]) => `${label.padEnd(labelWidth + 2)}${value}`),
    "",
  ];

  const comparison = buildComparison(result);
  const formatted = comparison.map((row) => ({
    label: row.label,
    fromBase: formatMoney(row.fromBase, currency),
    fromTotal: formatMoney(row.fromTotal, currency),
  }));

  const colLabel = Math.max(...formatted.map((row) => row.label.length), "Tax view".length);
  const colA = Math.max(...formatted.map((row) => row.fromBase.length), "From base".length);
  const colB = Math.max(...formatted.map((row) => row.fromTotal.length), "From total".length);

  lines.push(`${"Tax view".padEnd(colLabel)}  ${"From base".padStart(colA)}  ${"From total".padStart(colB)}`);
  for (const row of formatted) {
    lines.push(`${row.label.padEnd(colLabel)}  ${row.fromBase.padStart(colA)}  ${row.fromTotal.padStart(colB)}`);
  }

  lines.push("", `Generated ${formatTimestamp(result.timestamp)}`);

  return lines.join("\n");
}
