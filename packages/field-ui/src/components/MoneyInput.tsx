import { useState } from "react";
import { formatDollars, parseCurrencyToCents } from "../shared/money";

/**
 * Reusable currency input. Money is stored as integer **cents**; the user only
 * ever sees and types **dollars** — no manual cents conversion. Input is
 * tolerant: `8500`, `8,500`, or `$8,500.50` all parse (thousands commas, a `$`
 * prefix and an optional decimal are accepted). While focused the field shows
 * the raw editable string so typing never fights a mid-keystroke reformat;
 * on blur it renders the `$X,XXX` (or `$X,XXX.XX`) display form.
 *
 * There was no shared money-input in the codebase (only the generic shared-ui
 * `Input`), so this lives at the app level. It is the single money-entry
 * control across the app — cost items, inspection price, service catalog &
 * per-inspection overrides, event-type price, invoice amount, repair credits
 * and repair/comment estimate ranges all route through it. For native/Conform
 * forms, pair it with a hidden field carrying `cents / 100` (dollars).
 */
export function MoneyInput({
  id,
  cents,
  onChange,
  onBlur,
  disabled,
  placeholder,
  className,
  ariaLabel,
  currency,
  locale,
}: {
  id?: string;
  cents: number | null;
  onChange: (cents: number | null) => void;
  onBlur?: () => void;
  disabled?: boolean;
  placeholder?: string;
  className?: string;
  ariaLabel?: string;
  /** ISO 4217 code for the display form. Omitted: USD, as every existing caller expects. */
  currency?: string;
  /** BCP 47 locale for the display form. Omitted: en-US. */
  locale?: string;
}) {
  const fmt = { ...(currency ? { currency } : {}), ...(locale ? { locale } : {}) };
  const [focused, setFocused] = useState(false);
  const [draft, setDraft] = useState("");

  // Plain, comma-free editable form (e.g. "8500" or "8500.5") seeded on focus.
  const editable = cents == null ? "" : String(cents / 100);
  const display = focused ? draft : cents == null ? "" : formatDollars(cents, fmt);

  return (
    <input
      id={id}
      type="text"
      inputMode="decimal"
      aria-label={ariaLabel}
      value={display}
      placeholder={placeholder ?? (currency ? formatDollars(0, fmt) : "$0")}
      disabled={disabled}
      // 16px floor (#541): iOS auto-zooms on focus below 16px. The caller's
      // classes carry layout and colour; the size stays here so a caller that
      // passes no size (or a smaller one) can never reintroduce the zoom.
      className={`text-[16px] ${className ?? ""}`}
      onFocus={() => {
        setDraft(editable);
        setFocused(true);
      }}
      onChange={(e) => {
        setDraft(e.target.value);
        onChange(parseCurrencyToCents(e.target.value));
      }}
      onBlur={() => {
        setFocused(false);
        onBlur?.();
      }}
    />
  );
}
