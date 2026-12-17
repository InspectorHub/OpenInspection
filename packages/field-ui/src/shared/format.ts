/**
 * The locale-aware formatters live in shared-ui now (the hub surfaces need
 * them too); this re-export keeps every existing import site working.
 */
export {
  formatDate,
  formatDateTime,
  formatNumber,
  formatRelativeTime,
  formatTime,
  formatCurrency,
  type DateInput,
} from "@core/shared-ui/format";
