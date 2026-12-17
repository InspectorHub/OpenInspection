/**
 * Locale-aware formatting for the hub surfaces. The implementations live in
 * shared-ui (one formatter set for the editor, the hub and the web app);
 * this module re-exports the subset hub callers use so the package surface
 * stays self-describing.
 */
export {
  cachedDateTimeFormat,
  cachedNumberFormat,
  formatCurrency,
  formatDate,
  formatDateTime,
  formatInspectionDateTime,
  formatTime,
  type DateInput,
  type InspectionDateTimeFormat,
} from "@inspectorhub/shared-ui";
