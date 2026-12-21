export type Mode = "target_net" | "checkout_total";

export interface TaxView {
  base: number;
  gst: number;
  qst: number;
  taxTotal: number;
  total: number;
}

export interface CalculationResult {
  currency: string;
  mode: Mode;
  timestamp: string;
  input: {
    amount: number;
    gstRate: number;
    qstRate: number;
    combinedTaxRate: number;
    roundStep: number;
    stripePercentFee: number;
    stripeFixedFee: number;
  };
  totals: {
    subtotalWithTax: number;
    rawTotalBeforeRounding: number;
    finalTotal: number;
    roundingAdjustment: number;
    roundingDirection: "up" | "none";
    stripeFee: number;
    effectiveFeeRate: number;
    netKept: number;
    netAfterTaxRemittance: number;
  };
  targetBased: TaxView;
  taxInclusive: TaxView;
}

export interface ApiErrorBody {
  error: string;
  message: string;
  details?: Array<{ path: string; message: string; code: string }>;
  timestamp?: string;
}

export interface DefaultsResponse {
  currency: string;
  mode: Mode;
  taxRates: { gst: number; qst: number; combined: number };
  roundStep: number;
  stripeFees: { percent: number; fixed: number };
  authRequired: boolean;
  limits: {
    rateLimit: { windowMs: number; max: number };
    maxBodyBytes: number;
  };
  endpoints: { calculate: string; defaults: string; health: string };
}

export interface CalculateRequest {
  mode: Mode;
  amount: number;
  currency: string;
  gstRate: number;
  qstRate: number;
  roundStep: number;
  stripePercentFee: number;
  stripeFixedFee: number;
}
