/**
 * The money helpers live in shared-ui now (the hub surfaces need them too);
 * this re-export keeps every existing import site working.
 */
export { formatCurrency } from "@core/shared-ui/format";
export {
  formatCents,
  formatCentsOrDash,
  formatDollars,
  parseCurrencyToCents,
  parseDollarsToCents,
  type MoneyOpts,
} from "@core/shared-ui/money";
