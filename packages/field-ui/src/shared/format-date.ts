/**
 * The shaped inspection date/time formatters live in shared-ui now (the hub
 * surfaces need them too); this re-export keeps every existing import site
 * working.
 */
export {
  formatInspectionDateTime,
  formatShapedDate,
  formatShapedDateTime,
  type InspectionDateTimeFormat,
} from "@core/shared-ui/format-date";
