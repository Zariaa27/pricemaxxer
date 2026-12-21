import { z } from "zod";
import type { PricingDefaults } from "./env-schema.js";

/**
 * Accepts numbers, and numeric strings such as "100" or "9,975" so that
 * form-driven clients and spreadsheet exports do not need to pre-cast.
 */
function decimalStringToNumber(value: unknown): unknown {
  if (typeof value === "string") {
    const trimmed = value.trim().replace(",", ".");
    if (trimmed === "") return value;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : value;
  }
  return value;
}

function money(label: string, max: number) {
  return z.preprocess(
    decimalStringToNumber,
    z
      .number({
        required_error: `${label} is required`,
        invalid_type_error: `${label} must be a number`,
      })
      .finite(`${label} must be a finite number`)
      .min(0, `${label} cannot be negative`)
      .max(max, `${label} must be at most ${max}`),
  );
}

function rate(label: string) {
  return z.preprocess(
    decimalStringToNumber,
    z
      .number({
        required_error: `${label} is required`,
        invalid_type_error: `${label} must be a number`,
      })
      .finite(`${label} must be a finite number`)
      .min(0, `${label} cannot be negative`)
      .max(100, `${label} must be at most 100 (percent)`),
  );
}

export function createCalculateSchema(defaults: PricingDefaults) {
  return z
    .object({
      mode: z
        .enum(["target_net", "checkout_total"], {
          errorMap: () => ({
            message: 'mode must be either "target_net" or "checkout_total"',
          }),
        })
        .default("target_net"),

      amount: money("amount", 100_000_000),

      currency: z
        .string()
        .trim()
        .regex(/^[A-Za-z]{3}$/, "currency must be a 3-letter ISO code such as CAD")
        .transform((value) => value.toUpperCase())
        .default(defaults.currency),

      gstRate: rate("gstRate").default(defaults.gstRate),
      qstRate: rate("qstRate").default(defaults.qstRate),

      roundStep: z.preprocess(
        decimalStringToNumber,
        z
          .number({
            required_error: "roundStep is required",
            invalid_type_error: "roundStep must be a number",
          })
          .finite("roundStep must be a finite number")
          .gt(0, "roundStep must be greater than 0")
          .max(1000, "roundStep must be at most 1000"),
      ).default(defaults.roundStep),

      stripePercentFee: z.preprocess(
        decimalStringToNumber,
        z
          .number({
            required_error: "stripePercentFee is required",
            invalid_type_error: "stripePercentFee must be a number",
          })
          .finite("stripePercentFee must be a finite number")
          .min(0, "stripePercentFee cannot be negative")
          .lt(100, "stripePercentFee must be below 100 (percent)"),
      ).default(defaults.stripePercentFee),

      stripeFixedFee: money("stripeFixedFee", 1_000_000).default(
        defaults.stripeFixedFee,
      ),
    })
    .strict("Unknown field in request body");
}

export type CalculateSchema = ReturnType<typeof createCalculateSchema>;
export type CalculateInput = z.infer<CalculateSchema>;

export function formatIssues(error: z.ZodError) {
  return error.issues.map((issue) => ({
    path: issue.path.length > 0 ? issue.path.join(".") : "(body)",
    message: issue.message,
    code: issue.code,
  }));
}
