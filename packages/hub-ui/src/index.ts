/**
 * @inspectorhub/hub-ui — the inspection-hub surfaces shared by the web app
 * and other hosts: sending a report or a text, the message thread, and the
 * invoice payment surfaces.
 *
 * The package is presentational. Data arrives via props, mutations leave via
 * callback ports (`onSend`, `onRecordPayment`, …) that the host implements
 * with its own transport, and every user-facing string arrives as the
 * injected `HubMessages` dictionary — the package imports no i18n runtime and
 * no router. Mount `HubUiProvider` above the surfaces.
 */
export { HubUiProvider, useHubMessages, type HubMessages } from "./messages";
export {
  ROLE_KINDS,
  type RoleKind,
  type HubPerson,
  type AdHocRecipient,
  type AdHocRole,
  type SkippedRecipient,
  type DeliveryOutcome,
  type DeliveryRow,
  type MessageRow,
  type SendRecipient,
} from "./types";
export { SendReportModal } from "./SendReportModal";
export { SendSmsModal } from "./SendSmsModal";
export { SendReportAdHoc } from "./SendReportAdHoc";
export { SendDeliveryResult, DeliveryAnnouncement } from "./SendDeliveryResult";
export { MessageThread, type MessageThreadProps, type ThreadMessage } from "./MessageThread";
export {
  InvoiceStatusCell,
  InvoiceAmountCell,
  remainingCents,
  paymentMethodLabel,
  type StatusInvoice,
} from "./InvoiceCells";
export {
  PaymentsModal,
  type PaymentRow,
  type PaymentsResult,
  type RecordPaymentInput,
  type CorrectPaymentInput,
} from "./PaymentsModal";
export {
  bucketMessages,
  dayKeyInZone,
  dayLabel,
  deliveryReasonText,
  knownReasonText,
  reasonText,
  type MessageDay,
} from "./communication";
export { keepNotReached } from "./send-delivery";
export { automationWarningsForSelected, type AutomationDeliveryWarning } from "./automation-warning";
export { civilToInstantISO, todayInZone } from "./civil-time";
export { formatCurrency, formatDate, cachedDateTimeFormat, cachedNumberFormat, type DateInput } from "./format";
export { useSettledAfterShown } from "./useSettledAfterShown";
export { VerificationCancelledError } from "./verification-cancelled";
export { kindLabel, type Contact, type RoleProfile, type MessageTemplateOption } from "./contacts";
export { ContactModal, type ContactModalProps, type ContactFormField } from "./ContactModal";
export { ContactsTable, type ContactsTableProps } from "./ContactsTable";
export { ContactCardList } from "./ContactCardList";
export {
  startOfWeek,
  addDays,
  defaultCalendarScope,
  calendarItemToEvent,
  calendarItemHref,
  isEventDraggable,
  isSameDay,
  civilDateOf,
  blockFormSeed,
  isAllDayEvent,
  eventStartHour,
  bucketEventsByCivilDate,
  eventColor,
  type CalendarEvent,
  type CalendarItem,
  type CalendarScope,
  type ViewMode,
  type BlockFormSeed,
} from "./calendar-helpers";
export { DayView } from "./DayView";
export { WeekView } from "./WeekView";
export { MonthView } from "./MonthView";
export { CalendarDatePicker } from "./CalendarDatePicker";
export { CalendarNavBar } from "./CalendarNavBar";
export { CalendarEventModal } from "./CalendarEventModal";
