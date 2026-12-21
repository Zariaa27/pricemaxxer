import {
  breakdownToText,
  buildComparison,
  buildRows,
  modeLabel,
  totalNote,
} from "../lib/breakdown";
import { formatMoney, formatPercent } from "../lib/format";
import type { CalculationResult } from "../lib/types";
import { CopyButton } from "./CopyButton";

interface BreakdownCardProps {
  result: CalculationResult | null;
  loading: boolean;
  error: string | null;
  hasInputErrors: boolean;
  compare: boolean;
  onCompareChange: (value: boolean) => void;
}

function statusInfo(
  result: CalculationResult | null,
  loading: boolean,
  error: string | null,
): { dot: string; label: string } {
  if (error) return { dot: "dot dot--error", label: "Request failed" };
  if (loading) return { dot: "dot dot--busy", label: "Updating…" };
  if (result) return { dot: "dot dot--ok", label: "Live" };
  return { dot: "dot", label: "Waiting for input" };
}

export function BreakdownCard({
  result,
  loading,
  error,
  hasInputErrors,
  compare,
  onCompareChange,
}: BreakdownCardProps) {
  const status = statusInfo(result, loading, error);
  const showResult = Boolean(result) && !error && !hasInputErrors && result !== null;

  return (
    <section className="panel" aria-labelledby="breakdown-title">
      <div className="panel__head">
        <h2 className="panel__title" id="breakdown-title">
          Live breakdown
        </h2>
        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          {result && showResult ? <span className="pill">{modeLabel(result.mode)}</span> : null}
          <span className="status" role="status">
            <span className={status.dot} aria-hidden="true" />
            {status.label}
          </span>
          {result && showResult ? (
            <CopyButton text={breakdownToText(result)} label="Copy breakdown" copiedLabel="Copied" />
          ) : null}
        </div>
      </div>

      <div className="panel__body">
        {error ? (
          <div className="state" role="alert">
            <p className="state__title">The API could not calculate this</p>
            <p className="state__body">{error}</p>
          </div>
        ) : hasInputErrors || !result || !showResult ? (
          hasInputErrors ? (
            <div className="state state--neutral">
              <p className="state__title">Waiting for valid inputs</p>
              <p className="state__body">
                Fix the highlighted fields on the left and the breakdown will update here
                automatically.
              </p>
            </div>
          ) : (
            <p className="skeleton">Calculating your breakdown…</p>
          )
        ) : (
          <BreakdownView result={result} compare={compare} onCompareChange={onCompareChange} />
        )}
      </div>
    </section>
  );
}

interface BreakdownViewProps {
  result: CalculationResult;
  compare: boolean;
  onCompareChange: (value: boolean) => void;
}

function BreakdownView({ result, compare, onCompareChange }: BreakdownViewProps) {
  const { currency, totals, input } = result;
  const rows = buildRows(result);
  const comparison = buildComparison(result);

  return (
    <div className="breakdown">
      <div className="lines">
        {rows.map((row) => {
          const classes = [
            "line",
            row.kind === "muted" ? "line--muted" : "",
            row.kind === "sum" ? "line--sum" : "",
            row.rule ? "line--rule" : "",
          ]
            .filter(Boolean)
            .join(" ");

          return (
            <div key={row.label} className={classes}>
              <div className="line__label">
                {row.label}
                {row.note ? <span className="line__note">{row.note}</span> : null}
              </div>
              <div className="line__value">{formatMoney(row.value, currency)}</div>
            </div>
          );
        })}
      </div>

      <div className="total">
        <div className="total__left">
          <span className="total__label">Customer total</span>
          <span className="total__note">{totalNote(result)}</span>
        </div>
        <div className="total__value">{formatMoney(totals.finalTotal, currency)}</div>
      </div>

      <div className="net">
        <div>
          <span className="net__label">Stripe fee on total</span>
          <span className="line__note" style={{ textAlign: "left" }}>
            effective {formatPercent(totals.effectiveFeeRate)} of the total
          </span>
        </div>
        <span className="net__value">
          −{formatMoney(totals.stripeFee, currency)}
        </span>
      </div>

      <div className="net net--tight">
        <div>
          <span className="net__label">Estimated net kept</span>
          <span className="line__note" style={{ textAlign: "left" }}>
            ≈ {formatMoney(totals.netAfterTaxRemittance, currency)} after remitting{" "}
            {formatMoney(result.taxInclusive.taxTotal, currency)} tax
          </span>
        </div>
        <span className="net__value">{formatMoney(totals.netKept, currency)}</span>
      </div>

      <div style={{ marginTop: 16 }}>
        <label className="checkrow">
          <input
            type="checkbox"
            checked={compare}
            onChange={(event) => onCompareChange(event.target.checked)}
            aria-controls="tax-comparison"
          />
          <span className="checkrow__text">
            <span className="checkrow__label">
              Target-based vs. tax-inclusive extracted tax
            </span>
            <span className="checkrow__hint">
              {compare
                ? "Showing both views. “From base” is charged on the pre-tax price; “from total” is backed out of the final customer total."
                : "Turn on to compare the taxes calculated from the base price with those extracted from the final total."}
            </span>
          </span>
        </label>
      </div>

      {compare ? (
        <div className="compare" id="tax-comparison">
          <div className="compare__title">
            <span>Tax view</span>
            <span>
              {formatPercent(input.gstRate)} + {formatPercent(input.qstRate)}
            </span>
          </div>
          <table>
            <thead>
              <tr>
                <th scope="col">Line</th>
                <th scope="col">From base</th>
                <th scope="col">From total</th>
              </tr>
            </thead>
            <tbody>
              {comparison.map((row) => (
                <tr key={row.label}>
                  <td>{row.label}</td>
                  <td>{formatMoney(row.fromBase, currency)}</td>
                  <td>{formatMoney(row.fromTotal, currency)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="compare__note">
            {result.mode === "target_net" ? (
              <>
                From total backs the tax out of {formatMoney(totals.finalTotal, currency)} at{" "}
                {formatPercent(input.combinedTaxRate)} combined, so the Stripe fee is treated as
                taxable and the tax figure is higher than the target-based amount.
              </>
            ) : (
              <>
                From total is {formatMoney(totals.finalTotal, currency)} minus the pre-tax base.
                From base applies GST and QST to that base directly, so the two views can differ
                by a cent from rounding.
              </>
            )}
          </p>
        </div>
      ) : null}
    </div>
  );
}
