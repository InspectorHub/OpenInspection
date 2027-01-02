// Re-export the domain-kernel status modules for app-side use.
// No bare status string literals in app code — import from here.

export {
  INSPECTION_STATUS,
} from '../../packages/domain/src/status/inspection-status';

export {
  REPORT_STATUS,
  isReportPublished,
} from '../../packages/domain/src/status/report-status';


// ------------------------------------------------------------------
//  Shared status display helpers (single source — no per-route copies)
// ------------------------------------------------------------------

// The display helpers live in @inspectorhub/hub-ui with the detail cards
// that render them; re-exported so existing import sites keep working.
export { humanizeStatus, statusTone, capitalize } from "@core/hub-ui";
