/**
 * `<input type="datetime-local">` ⇄ ISO conversions. The implementation
 * lives in @inspectorhub/hub-ui with the detail cards that use it;
 * re-exported so existing import sites keep working.
 */
export { toLocalInputValue, fromLocalInputValue } from "@core/hub-ui";
