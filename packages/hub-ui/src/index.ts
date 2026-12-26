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
export { HubUiProvider, useHubMessages, type HubMessages, type HubMessagesSecondHalf } from "./messages";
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
  AgreementSignModal,
  type AgreementSignModalProps,
  type AgreementSignPayload,
  type AgreementSignerOption,
} from "./AgreementSignModal";
// Only the pad and its handle leave the package: the stroke data behind
// them stays inside signature-pad/, so a host can read the rendered image
// and nothing about how the mark was made.
export {
  SignaturePad,
  type SignaturePadHandle,
  type SignaturePadProps,
} from "./signature-pad/SignaturePad";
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
export { ConfirmDialog } from "./ConfirmDialog";
export { useSubmitLatch } from "./useSubmitLatch";
export type { HubSubmitPort } from "./types";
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
export { LoadFailedNotice } from "./LoadFailedNotice";
export { AllowanceResetNote } from "./AllowanceResetNote";
export {
  NewInspectionWizard,
  type WizardPorts,
} from "./wizard/NewInspectionWizard";
export type {
  WizardTemplate,
  WizardService,
  WizardTeamMember,
  AgentResult,
  ClientResult,
  AddressSelection,
} from "./wizard/wizard-types";
export { stepLabel } from "./wizard/wizard-types";
export {
  buildWizardSteps,
  stepBlockedReason,
  todayLocalISO,
  formatPriceCents,
  type WizardStepId,
  type StepGateState,
} from "./wizard/wizard-steps";
export {
  matchTemplates,
  summariseNewInspection,
  type NamedTemplate,
  type NewInspectionSummary,
  type NewInspectionSummaryInput,
} from "./wizard/wizard-review";
export {
  buildWizardCreatePayload,
  INSPECTION_PROPERTY_TYPES,
  type WizardCreateState,
} from "./wizard/wizard-submit";
export {
  WIZARD_DRAFT_KEY,
  WIZARD_DRAFT_MAX_AGE_MS,
  loadWizardDraft,
  saveWizardDraft,
  clearWizardDraft,
  isWizardDraftEmpty,
  localStorageWizardDraftStore,
  type WizardDraftState,
  type WizardDraftStore,
} from "./wizard/wizard-draft";
export {
  orderTemplatesForPicker,
  operatorStateFromRegion,
  isRecommendedTemplate,
  recommendedTemplateId,
  RECOMMENDED_TEMPLATE_NAME,
  type OrderableTemplate,
} from "./wizard/template-order";
export { conflictTimeRange } from "./wizard/conflict-time";
export { anchoredDropdownPlacement, DROPDOWN_GAP_PX, DROPDOWN_PREFERRED_MAX_PX, type DropdownPlacement, type AnchorRect } from "./wizard/dropdown-position";
export { useAnchoredDropdown } from "./wizard/useAnchoredDropdown";
export { useContactSearch, type ContactSearchController } from "./wizard/useContactSearch";
export type { ScheduleConflict, HolidayCheck } from "./wizard/useWizardSchedule";
export type { WizardCreateResult } from "./wizard/useWizardCreate";
export { WizardLayout } from "./wizard/WizardLayout";
export { WizardNotices } from "./wizard/WizardNotices";
export { PropertyStep } from "./wizard/PropertyStep";
export { PeopleStep } from "./wizard/PeopleStep";
export { ServicesStep } from "./wizard/ServicesStep";
export { ScheduleStep } from "./wizard/ScheduleStep";
export { TeamStep } from "./wizard/TeamStep";
export { ConfirmStep } from "./wizard/ConfirmStep";
export { ReviewPanel } from "./wizard/ReviewPanel";
export { TemplateCombobox } from "./wizard/TemplateCombobox";
export { ContactSuggestions, type SuggestedContact } from "./wizard/ContactSuggestions";
export { QuotaExceededPanel } from "./wizard/QuotaExceededPanel";
export {
  lifecycleState,
  humanizeStatus,
  statusTone,
  capitalize,
  toLocalInputValue,
  fromLocalInputValue,
  type PillTone,
} from "./detail/detail-helpers";
export { BlockHeading } from "./detail/BlockHeading";
export { PublishNotice, type PublishNoticeChoice } from "./detail/PublishNotice";
export { GateToggle } from "./detail/GateToggle";
export { ClientSmsConsent } from "./detail/ClientSmsConsent";
export { RetractReportControl, type RetractResult } from "./detail/RetractReportControl";
export { LifecycleCard } from "./detail/LifecycleCard";
export { ScheduleCard, type TeamMember } from "./detail/ScheduleCard";
export { ServicesCard, type ServiceLine, type CatalogService } from "./detail/ServicesCard";
export { InvoiceCard } from "./detail/InvoiceCard";
export { OrderDetailsCard } from "./detail/OrderDetailsCard";
export {
  VisitsCard,
  VisitRow,
  visitActions,
  type VisitStatus,
  type VisitRowData,
  type VisitTypeOption,
  type VisitAction,
  type VisitViewer,
} from "./detail/VisitsCard";
export { AddVisitModal } from "./detail/AddVisitModal";
export { ReportsCard, type ReportRow } from "./detail/ReportsCard";
