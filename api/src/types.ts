export type Mode = "target_net" | "checkout_total";

export type RoundingDirection = "up" | "none";

export interface PricingInput {
  mode: Mode;
  amount: number;
  currency: string;
  /** GST rate as a percentage, e.g. 5 for 5.000% */
  gstRate: number;
  /** QST rate as a percentage, e.g. 9.975 for 9.975% */
  qstRate: number;
  /** Round the final total up to a multiple of this amount, in currency units. */
  roundStep: number;
  /** Stripe percentage fee as a percentage, e.g. 2.9 */
  stripePercentFee: number;
  /** Stripe fixed fee in currency units, e.g. 0.3 */
  stripeFixedFee: number;
}

/** One view of a price, broken into its parts. */
export interface TaxView {
  /** Pre-tax amount this view is built from. */
  base: number;
  gst: number;
  qst: number;
  taxTotal: number;
  /** base + taxTotal */
  total: number;
}

export interface CalculationTotals {
  /** Pre-fee amount that must be collected: base + taxes. */
  subtotalWithTax: number;
  /** Total after the Stripe fee gross-up, rounded up to the nearest cent. */
  rawTotalBeforeRounding: number;
  /** Customer-facing total. A multiple of the round step in target_net mode. */
  finalTotal: number;
  /** finalTotal - rawTotalBeforeRounding */
  roundingAdjustment: number;
  roundingDirection: RoundingDirection;
  /** Stripe fee actually charged on finalTotal. */
  stripeFee: number;
  /** stripeFee as a percentage of finalTotal. */
  effectiveFeeRate: number;
  /** finalTotal - stripeFee */
  netKept: number;
  /** netKept minus the tax extracted from finalTotal. */
  netAfterTaxRemittance: number;
}

export interface CalculationInputEcho {
  amount: number;
  gstRate: number;
  qstRate: number;
  combinedTaxRate: number;
  roundStep: number;
  stripePercentFee: number;
  stripeFixedFee: number;
}

export interface CalculationResult {
  currency: string;
  mode: Mode;
  timestamp: string;
  input: CalculationInputEcho;
  totals: CalculationTotals;
  /** Taxes calculated from the pre-tax base price. */
  targetBased: TaxView;
  /** Taxes backed out of the final customer total. */
  taxInclusive: TaxView;
}
