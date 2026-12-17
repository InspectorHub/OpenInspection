/**
 * Locale-aware formatting for the hub surfaces, plus the memoised `Intl`
 * formatter constructors behind it. Building an `Intl.DateTimeFormat` loads
 * locale data and resolves the time zone; it costs far more than formatting
 * with one, and the set of distinct (locale, options) pairs a deployment uses
 * is tiny, so formatters are built once and reused. A formatter is immutable,
 * so sharing one instance is safe. A constructor that throws (for example an
 * unknown time zone) is never cached: the error is raised again on every
 * call, exactly as it was without the cache.
 */

const MAX_ENTRIES = 256;

function stableKey(locale: string | undefined, options: object | undefined): string {
  const entries = options
    ? Object.entries(options)
        .filter(([, v]) => v !== undefined)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    : [];
  // An absent locale (the runtime default) and an empty string (an invalid tag that throws) must not share a key.
  return `${locale === undefined ? "\u0000" : locale}|${JSON.stringify(entries)}`;
}

class FormatterCache<T> {
  private readonly entries = new Map<string, T>();

  get(locale: string | undefined, options: object | undefined, build: () => T): T {
    const key = stableKey(locale, options);
    const hit = this.entries.get(key);
    if (hit) return hit;
    const made = build();
    // Bounded: a runaway key space (for instance a per-user option) must not
    // grow without limit. Dropping everything is fine; the next call rebuilds.
    if (this.entries.size >= MAX_ENTRIES) this.entries.clear();
    this.entries.set(key, made);
    return made;
  }
}

const dateTime = new FormatterCache<Intl.DateTimeFormat>();
const number = new FormatterCache<Intl.NumberFormat>();

export function cachedDateTimeFormat(locale: string, options?: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  return dateTime.get(locale, options, () => new Intl.DateTimeFormat(locale, options));
}

export function cachedNumberFormat(locale: string, options?: Intl.NumberFormatOptions): Intl.NumberFormat {
  return number.get(locale, options, () => new Intl.NumberFormat(locale, options));
}

export type DateInput = string | number | Date | null | undefined;

/** Normalize input to a Date. Bare YYYY-MM-DD is anchored at UTC midnight (a
 *  civil date, no zone); everything else is parsed as-is. null on invalid. */
function toDate(value: DateInput): Date | null {
  if (value == null || value === "") return null;
  const civil = typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);
  const d = value instanceof Date ? value : new Date(civil ? `${value}T00:00:00.000Z` : value);
  return isNaN(d.getTime()) ? null : d;
}

export function formatDate(
  value: DateInput,
  opts: { locale: string; timeZone?: string; month?: "short" | "long" },
): string {
  const d = toDate(value);
  if (!d) return "";
  return cachedDateTimeFormat(opts.locale, {
    year: "numeric",
    month: opts.month ?? "short",
    day: "numeric",
    ...(opts.timeZone ? { timeZone: opts.timeZone } : {}),
  }).format(d);
}

/** Integer cents -> localized currency string, symbol form (`$1,234.50`). */
export function formatCurrency(cents: number, opts: { locale: string; currency: string }): string {
  return cachedNumberFormat(opts.locale, {
    style: "currency",
    currency: opts.currency,
    currencyDisplay: "narrowSymbol",
  }).format(cents / 100);
}
