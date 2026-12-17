/**
 * The display-format preferences live in shared-ui now (the hub surfaces need
 * them too); this re-export keeps every existing import site working.
 */
export {
  DATE_FORMATS,
  TIME_FORMATS,
  DEFAULT_DISPLAY_PREFS,
  isDateFormat,
  isTimeFormat,
  resolveDisplayPrefs,
  type DateFormat,
  type TimeFormat,
  type DisplayFormatPrefs,
  type DisplayFormatSource,
} from "@core/shared-ui/display-prefs";
