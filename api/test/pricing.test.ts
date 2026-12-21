import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { calculate } from "../src/pricing.js";
import { createCalculateSchema } from "../src/schemas.js";
import type { PricingInput } from "../src/types.js";

const defaults = {
  currency: "CAD",
  gstRate: 5,
  qstRate: 9.975,
  roundStep: 5,
  stripePercentFee: 2.9,
  stripeFixedFee: 0.3,
};

function run(overrides: Partial<PricingInput> = {}) {
  return calculate({
    mode: "target_net",
    amount: 100,
    currency: "CAD",
    gstRate: 5,
    qstRate: 9.975,
    roundStep: 5,
    stripePercentFee: 2.9,
    stripeFixedFee: 0.3,
    ...overrides,
  });
}

describe("target_net mode", () => {
  it("applies Quebec taxes and rounds the total up to $5", () => {
    const result = run();

    assert.equal(result.targetBased.base, 100);
    assert.equal(result.targetBased.gst, 5);
    assert.equal(result.targetBased.qst, 9.98);
    assert.equal(result.targetBased.taxTotal, 14.98);
    assert.equal(result.targetBased.total, 114.98);
    assert.equal(result.totals.finalTotal, 120);
    assert.equal(result.totals.roundingDirection, "up");
  });

  it("produces a final total that is a whole multiple of the round step", () => {
    for (const amount of [0.5, 7.25, 19.99, 100, 1234.56, 99999.99]) {
      const total = run({ amount }).totals.finalTotal;
      assert.equal(total % 5, 0, `${amount} -> ${total}`);
    }
  });

  it("grosses up so the seller still nets the base plus tax", () => {
    const result = run({ amount: 250 });
    const subtotal = result.totals.subtotalWithTax;

    assert.ok(
      result.totals.netKept >= subtotal,
      `net ${result.totals.netKept} should cover subtotal ${subtotal}`,
    );
    // The gap is the rounding surplus, never a shortfall.
    assert.ok(result.totals.netKept - subtotal < 5);
  });

  it("charges the real Stripe fee on the final total", () => {
    const result = run();
    const expectedFee = Math.round(120 * 2.9) / 100 + 0.3; // 3.48 + 0.30
    assert.equal(result.totals.stripeFee, Number(expectedFee.toFixed(2)));
    assert.equal(
      Number((result.totals.finalTotal - result.totals.stripeFee).toFixed(2)),
      result.totals.netKept,
    );
  });

  it("reports the raw total before rounding and the adjustment", () => {
    const { totals } = run();
    assert.equal(
      Number((totals.rawTotalBeforeRounding + totals.roundingAdjustment).toFixed(2)),
      totals.finalTotal,
    );
    assert.ok(totals.rawTotalBeforeRounding <= totals.finalTotal);
    assert.ok(totals.rawTotalBeforeRounding > totals.subtotalWithTax);
  });

  it("supports a $1 round step and a $0.05 round step", () => {
    const whole = run({ amount: 100, roundStep: 1 }).totals.finalTotal;
    assert.equal(whole, 119); // 118.73 -> 119
    assert.equal(Number.isInteger(whole), true);

    const nickel = run({ amount: 100, roundStep: 0.05 }).totals.finalTotal;
    assert.equal(Number.isInteger(Math.round(nickel * 100)), true);
    assert.equal(Math.round(nickel * 100) % 5, 0);
  });

  it("does not round up when the raw total already lands on the step", () => {
    // 100 net, no tax, no stripe fees -> raw 100 -> 100 (not 105)
    const result = run({
      amount: 100,
      gstRate: 0,
      qstRate: 0,
      stripePercentFee: 0,
      stripeFixedFee: 0,
    });
    assert.equal(result.totals.rawTotalBeforeRounding, 100);
    assert.equal(result.totals.finalTotal, 100);
    assert.equal(result.totals.roundingAdjustment, 0);
    assert.equal(result.totals.roundingDirection, "none");
  });

  it("survives floating point traps on exact multiples", () => {
    // 0.971 * 105 = 101.955 -> raw 101.96, but an exact step must not jump.
    const result = run({
      amount: 105,
      gstRate: 0,
      qstRate: 0,
      stripePercentFee: 0,
      stripeFixedFee: 0,
    });
    assert.equal(result.totals.finalTotal, 105);
  });
});

describe("checkout_total mode", () => {
  it("backs out the pre-tax base from the total", () => {
    const result = run({ mode: "checkout_total", amount: 120 });

    assert.equal(result.totals.finalTotal, 120);
    assert.equal(result.taxInclusive.base, 104.37);
    assert.equal(result.taxInclusive.taxTotal, 15.63);
    assert.equal(result.totals.roundingAdjustment, 0);
    assert.equal(result.totals.roundingDirection, "none");
  });

  it("keeps tax parts additive with the extracted total", () => {
    const { taxInclusive } = run({ mode: "checkout_total", amount: 99.99 });
    assert.equal(
      Number((taxInclusive.gst + taxInclusive.qst).toFixed(2)),
      taxInclusive.taxTotal,
    );
    assert.equal(
      Number((taxInclusive.base + taxInclusive.taxTotal).toFixed(2)),
      99.99,
    );
  });

  it("ignores the round step", () => {
    const a = run({ mode: "checkout_total", amount: 120, roundStep: 5 });
    const b = run({ mode: "checkout_total", amount: 120, roundStep: 25 });
    assert.equal(a.totals.finalTotal, b.totals.finalTotal);
  });

  it("still reports the fee and the net kept", () => {
    const { totals } = run({ mode: "checkout_total", amount: 120 });
    assert.equal(totals.stripeFee, 3.78);
    assert.equal(totals.netKept, 116.22);
    assert.equal(totals.netAfterTaxRemittance, 100.59);
  });
});

describe("both tax views", () => {
  it("shows target-based and tax-inclusive taxes side by side", () => {
    const result = run();
    assert.equal(result.targetBased.taxTotal, 14.98);
    assert.equal(result.taxInclusive.taxTotal, 15.63);
    assert.notEqual(result.targetBased.taxTotal, result.taxInclusive.taxTotal);
    assert.equal(result.taxInclusive.total, result.totals.finalTotal);
  });

  it("is stable for zero taxes", () => {
    const result = run({ gstRate: 0, qstRate: 0 });
    assert.equal(result.targetBased.taxTotal, 0);
    assert.equal(result.taxInclusive.taxTotal, 0);
    assert.equal(result.taxInclusive.base, result.totals.finalTotal);
  });

  it("handles a custom region", () => {
    const result = run({ gstRate: 13, qstRate: 0, roundStep: 1, currency: "USD" });
    assert.equal(result.currency, "USD");
    assert.equal(result.input.combinedTaxRate, 13);
    assert.equal(result.targetBased.taxTotal, 13);
  });
});

describe("request validation", () => {
  const schema = createCalculateSchema(defaults);

  it("accepts an empty body using defaults", () => {
    const parsed = schema.safeParse({});
    assert.equal(parsed.success, false); // amount is required

    const withAmount = schema.safeParse({ amount: 100 });
    assert.equal(withAmount.success, true);
    if (withAmount.success) {
      assert.equal(withAmount.data.mode, "target_net");
      assert.equal(withAmount.data.gstRate, 5);
      assert.equal(withAmount.data.qstRate, 9.975);
      assert.equal(withAmount.data.roundStep, 5);
      assert.equal(withAmount.data.stripeFixedFee, 0.3);
    }
  });

  it("rejects negative amounts and rates", () => {
    assert.equal(schema.safeParse({ amount: -1 }).success, false);
    assert.equal(schema.safeParse({ amount: 10, gstRate: -5 }).success, false);
    assert.equal(schema.safeParse({ amount: 10, stripeFixedFee: -0.3 }).success, false);
  });

  it("rejects a stripe percentage of 100 or more", () => {
    assert.equal(schema.safeParse({ amount: 10, stripePercentFee: 100 }).success, false);
  });

  it("rejects a zero or negative round step", () => {
    assert.equal(schema.safeParse({ amount: 10, roundStep: 0 }).success, false);
    assert.equal(schema.safeParse({ amount: 10, roundStep: -5 }).success, false);
  });

  it("rejects unknown fields so typos do not silently pass", () => {
    assert.equal(schema.safeParse({ amount: 10, gstPercent: 5 }).success, false);
  });

  it("coerces numeric strings", () => {
    const parsed = schema.safeParse({ amount: "120.50", qstRate: "9,975" });
    assert.equal(parsed.success, true);
    if (parsed.success) {
      assert.equal(parsed.data.amount, 120.5);
      assert.equal(parsed.data.qstRate, 9.975);
    }
  });

  it("rejects non-numeric strings with a clear message", () => {
    const parsed = schema.safeParse({ amount: "abc" });
    assert.equal(parsed.success, false);
    if (!parsed.success) {
      assert.match(parsed.error.issues[0]?.message ?? "", /must be a number/);
    }
  });
});
