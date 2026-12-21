const moneyFormatters = new Map<string, Intl.NumberFormat>();

function moneyFormatter(currency: string): Intl.NumberFormat {
  const cached = moneyFormatters.get(currency);
  if (cached) return cached;

  let formatter: Intl.NumberFormat;
  try {
    formatter = new Intl.NumberFormat("en-CA", {
      style: "currency",
      currency,
      currencyDisplay: "narrowSymbol",
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
  } catch {
    formatter = new Intl.NumberFormat("en-CA", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
  }

  moneyFormatters.set(currency, formatter);
  return formatter;
}

export function formatMoney(value: number, currency = "CAD"): string {
  const safe = Number.isFinite(value) ? value : 0;
  return moneyFormatter(currency).format(safe);
}

const symbolCache = new Map<string, string>();

/** "$" for CAD/USD, "€" for EUR, and so on. Falls back to the code itself. */
export function currencySymbol(currency: string): string {
  const cached = symbolCache.get(currency);
  if (cached) return cached;

  let symbol = currency;
  try {
    const parts = new Intl.NumberFormat("en-CA", {
      style: "currency",
      currency,
      currencyDisplay: "narrowSymbol",
    }).formatToParts(0);
    symbol = parts.find((part) => part.type === "currency")?.value ?? currency;
  } catch {
    symbol = currency;
  }

  symbolCache.set(currency, symbol);
  return symbol;
}

const percentFormatter = new Intl.NumberFormat("en-CA", {
  minimumFractionDigits: 3,
  maximumFractionDigits: 3,
});

export function formatPercent(value: number): string {
  const safe = Number.isFinite(value) ? value : 0;
  return `${percentFormatter.format(safe)}%`;
}

const plainFormatter = new Intl.NumberFormat("en-CA", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export function formatPlain(value: number): string {
  const safe = Number.isFinite(value) ? value : 0;
  return plainFormatter.format(safe);
}

/** Compact step label: 5 -> "$5", 1 -> "$1", 0.05 -> "$0.05" */
export function formatStep(value: number, currency = "CAD"): string {
  const digits = Number.isInteger(value) ? 0 : 2;
  try {
    return new Intl.NumberFormat("en-CA", {
      style: "currency",
      currency,
      currencyDisplay: "narrowSymbol",
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    }).format(value);
  } catch {
    return String(value);
  }
}

export function formatTimestamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  // dateStyle/timeStyle cannot be combined with timeZoneName, so spell it out.
  return new Intl.DateTimeFormat("en-CA", {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    timeZoneName: "short",
  }).format(date);
}
