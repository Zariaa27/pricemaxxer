import type {
  CalculationResult,
  PricingInput,
  RoundingDirection,
  TaxView,
} from "./types.js";

/**
 * All money is handled in integer cents. Percentages are only used as ratios
 * while computing those cents, so line items always add up exactly and the
 * final total is an exact multiple of the round step.
 */

/** Absorbs binary floating point noise (1e-7 cents = 1e-9 dollars). */
const CENT_EPSILON = 1e-7;

/** 12.34 -> 1234 */
export function toCents(value: number): number {
  return Math.round(value * 100 + (value < 0 ? -CENT_EPSILON : CENT_EPSILON));
}

/** 1234 -> 12.34 */
export function fromCents(cents: number): number {
  return Math.round(cents) / 100;
}

/** Round half away from zero, at the cent. */
function roundCents(value: number): number {
  return Math.round(value + CENT_EPSILON);
}

/** Round up, at the cent. Used wherever the customer must cover the value. */
function ceilCents(value: number): number {
  return Math.ceil(value - CENT_EPSILON);
}

function ceilToStep(cents: number, stepCents: number): number {
  return Math.ceil(cents / stepCents - 1e-9) * stepCents;
}

/** Split a tax total proportionally to the configured GST/QST rates. */
function splitTax(taxCents: number, gstRate: number, qstRate: number) {
  const combined = gstRate + qstRate;
  if (taxCents === 0 || combined <= 0) {
    return { gstCents: 0, qstCents: 0 };
  }
  const gstCents = Math.min(Math.max(roundCents((taxCents * gstRate) / combined), 0), taxCents);
  return { gstCents, qstCents: taxCents - gstCents };
}

/** Taxes charged on a pre-tax base, each tax rounded to the cent. */
function viewFromBase(baseCents: number, gstRate: number, qstRate: number): TaxView {
  const gstCents = roundCents((baseCents * gstRate) / 100);
  const qstCents = roundCents((baseCents * qstRate) / 100);
  const taxCents = gstCents + qstCents;
  return {
    base: fromCents(baseCents),
    gst: fromCents(gstCents),
    qst: fromCents(qstCents),
    taxTotal: fromCents(taxCents),
    total: fromCents(baseCents + taxCents),
  };
}

/** Taxes implied by a tax-inclusive total: base = total / (1 + combined). */
function viewFromTotal(
  totalCents: number,
  gstRate: number,
  qstRate: number,
): TaxView {
  const combined = (gstRate + qstRate) / 100;
  const baseCents = roundCents(totalCents / (1 + combined));
  const taxCents = totalCents - baseCents;
  const { gstCents, qstCents } = splitTax(taxCents, gstRate, qstRate);
  return {
    base: fromCents(baseCents),
    gst: fromCents(gstCents),
    qst: fromCents(qstCents),
    taxTotal: fromCents(taxCents),
    total: fromCents(totalCents),
  };
}

export interface Intermediate {
  baseCents: number;
  gstCents: number;
  qstCents: number;
  taxCents: number;
  subtotalCents: number;
  rawCents: number;
  finalCents: number;
  adjustmentCents: number;
  direction: RoundingDirection;
  feeCents: number;
  netCents: number;
}

export function calculateBreakdown(input: PricingInput): Intermediate {
  const { gstRate, qstRate, mode } = input;
  const combinedRate = gstRate + qstRate;
  const stripeRate = input.stripePercentFee / 100;
  const fixedCents = toCents(input.stripeFixedFee);
  const stepCents = Math.max(1, toCents(input.roundStep));

  let baseCents: number;
  let gstCents: number;
  let qstCents: number;
  let subtotalCents: number;
  let rawCents: number;
  let finalCents: number;
  let direction: RoundingDirection;

  if (mode === "target_net") {
    // 1. Start from the pre-tax base the seller wants to net.
    baseCents = toCents(input.amount);
    gstCents = roundCents((baseCents * gstRate) / 100);
    qstCents = roundCents((baseCents * qstRate) / 100);
    subtotalCents = baseCents + gstCents + qstCents;

    // 2. Gross up so that total - (total * p + fixed) = subtotal.
    //    total = (subtotal + fixed) / (1 - p)
    const denominator = 1 - stripeRate;
    rawCents = ceilCents((subtotalCents + fixedCents) / denominator);

    // 3. Round the customer-facing total UP to the next step.
    finalCents = ceilToStep(rawCents, stepCents);
    direction = finalCents > rawCents ? "up" : "none";
  } else {
    // Checkout total: the customer-facing number is the input. Back out tax.
    finalCents = toCents(input.amount);
    const combined = combinedRate / 100;
    baseCents = roundCents(finalCents / (1 + combined));
    const taxCents = finalCents - baseCents;
    const split = splitTax(taxCents, gstRate, qstRate);
    gstCents = split.gstCents;
    qstCents = split.qstCents;
    subtotalCents = finalCents;
    rawCents = finalCents;
    direction = "none";
  }

  const adjustmentCents = finalCents - rawCents;
  const feeCents = roundCents((finalCents * input.stripePercentFee) / 100) + fixedCents;
  const netCents = finalCents - feeCents;

  return {
    baseCents,
    gstCents,
    qstCents,
    taxCents: gstCents + qstCents,
    subtotalCents,
    rawCents,
    finalCents,
    adjustmentCents,
    direction,
    feeCents,
    netCents,
  };
}

export function calculate(input: PricingInput): CalculationResult {
  const combinedRate = input.gstRate + input.qstRate;
  const breakdown = calculateBreakdown(input);
  const targetBased = viewFromBase(breakdown.baseCents, input.gstRate, input.qstRate);
  const taxInclusive = viewFromTotal(breakdown.finalCents, input.gstRate, input.qstRate);

  return {
    currency: input.currency,
    mode: input.mode,
    timestamp: new Date().toISOString(),
    input: {
      amount: fromCents(toCents(input.amount)),
      gstRate: input.gstRate,
      qstRate: input.qstRate,
      combinedTaxRate: Math.round(combinedRate * 1e6) / 1e6,
      roundStep: input.roundStep,
      stripePercentFee: input.stripePercentFee,
      stripeFixedFee: input.stripeFixedFee,
    },
    totals: {
      subtotalWithTax: fromCents(breakdown.subtotalCents),
      rawTotalBeforeRounding: fromCents(breakdown.rawCents),
      finalTotal: fromCents(breakdown.finalCents),
      roundingAdjustment: fromCents(breakdown.adjustmentCents),
      roundingDirection: breakdown.direction,
      stripeFee: fromCents(breakdown.feeCents),
      effectiveFeeRate:
        breakdown.finalCents > 0
          ? Math.round((breakdown.feeCents / breakdown.finalCents) * 1e6) / 1e4
          : 0,
      netKept: fromCents(breakdown.netCents),
      netAfterTaxRemittance: fromCents(
        breakdown.netCents - toCents(taxInclusive.taxTotal),
      ),
    },
    targetBased,
    taxInclusive,
  };
}
