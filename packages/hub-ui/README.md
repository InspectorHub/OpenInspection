# @inspectorhub/hub-ui

The OpenInspection inspection-hub surfaces as an embeddable React package, so
the web app and other hosts share one implementation of the work around an
inspection: creating one (the new-inspection wizard), the contacts surfaces,
the calendar views, the inspection detail cards, sending the report or a text
to the people on the job, the message thread (with its attachment port),
on-site agreement signing, and the invoice payment surfaces.

**Status: pre-1.0.** While the version is below 1.0 a minor release can change
the exported surface, and a patch release should not. Pin the exact version you
tested (or a `~`/`^` range, which for `0.x` only receives patch releases) and
upgrade deliberately after reading the [changelog](./CHANGELOG.md); your
lockfile records the version you built with.

## What the build exports

Built with `npm run build -w @inspectorhub/hub-ui` (ESM only, React and
react-dom external; the shared-ui primitives are bundled into dist):

| Entry | Contents |
|---|---|
| `@inspectorhub/hub-ui` | The surfaces and host contract listed below |

| Group | Exports |
|---|---|
| Create | `NewInspectionWizard` (with its `WizardPorts` host contract), `LoadFailedNotice`, `AllowanceResetNote` |
| Contacts | `ContactModal`, `ContactsTable`, `ContactCardList`, `kindLabel` |
| Calendar | `DayView`, `WeekView`, `MonthView`, `CalendarNavBar`, `CalendarDatePicker`, `CalendarEventModal`, and the layout helpers (`layoutDayEvents`, `calendarItemHref`, …) |
| Inspection detail | `BlockHeading`, `PublishNotice`, `GateToggle`, `ClientSmsConsent`, `RetractReportControl`, `LifecycleCard`, `ScheduleCard`, `ServicesCard`, `InvoiceCard`, `OrderDetailsCard`, `VisitsCard`, `AddVisitModal`, `ReportsCard` |
| Send | `SendReportModal`, `SendSmsModal`, `SendReportAdHoc`, `SendDeliveryResult`, `DeliveryAnnouncement` |
| Messages | `MessageThread` (attachments leave through its `onAttach` port and download through `attachmentHref`; omit `onAttach` and no attach button renders) |
| Agreement signing | `AgreementSignModal`, `SignaturePad` |
| Invoices | `InvoiceStatusCell`, `InvoiceAmountCell`, `PaymentsModal`, `remainingCents`, `paymentMethodLabel` |
| Host contract | `HubUiProvider`, `useHubMessages`, `HubMessages`, `HubSubmitPort` (a guarded submit the host implements), and the data/port types (`HubPerson`, `SendRecipient`, `DeliveryOutcome`, `RecordPaymentInput`, `WizardPorts`, …) |
| Pure logic | `bucketMessages`, `dayKeyInZone`, `dayLabel`, `deliveryReasonText`, `knownReasonText`, `reasonText`, `keepNotReached`, `automationWarningsForSelected`, `civilToInstantISO`, `todayInZone`, `formatCurrency`, `formatDate`, `useSettledAfterShown`, `useSubmitLatch`, `ConfirmDialog`, `VerificationCancelledError` |

## The host contract

The package is presentational. It imports no router and no i18n runtime:

- **Data arrives via props** — the people on the inspection, the messages, the
  invoice and its payments.
- **Mutations leave via callback ports** — `onSend(recipients)`,
  `onRecordPayment(input)`, `onCorrectPayment(input)`, `onSend(body)` on the
  thread (and `onAttach(file)` for a thread attachment); the detail cards write through a `HubSubmitPort` (the host's guarded
  submit plus its in-flight state and narrowed failure), and the wizard
  through its `WizardPorts` (searches, conflict/holiday checks, create). The
  host implements each port with its own transport (and any human check or
  duplicate-submit guard in front of it) and reports the outcome back through
  props (`delivery`, `error`, `result`, `busy`). Navigation leaves the same
  way: link slots the host renders, with button fallbacks.
- **Words arrive as a dictionary** — every user-facing string is read from the
  `HubMessages` dictionary the host injects through `HubUiProvider`. Build it
  from the host's own message catalogue; the keys keep the catalogue's names.

```tsx
import { HubUiProvider, SendReportModal } from '@inspectorhub/hub-ui';

<HubUiProvider messages={myMessages}>
  <SendReportModal
    people={people}
    submitting={sending}
    delivery={delivery}
    onSend={(recipients) => postSendReport(recipients)}
    onDeliveryBack={clearDelivery}
    onClose={close}
    adHocRoles={adHocRoles}
  />
</HubUiProvider>
```

## Theme

The surfaces paint with the same `ih-*` design tokens as the field editor.
The token layer is owned by `@inspectorhub/field-ui`; in the host's stylesheet,
after Tailwind:

```css
@import "tailwindcss";
@import "@inspectorhub/field-ui/theme.css";
@source "../node_modules/@inspectorhub/field-ui/dist";
@source "../node_modules/@inspectorhub/hub-ui/dist";
```

## Peer dependencies

`react` and `react-dom` (19.x) only — `@inspectorhub/field-ui` is not a peer
dependency and is not needed for the JavaScript. The shared design-system
primitives are bundled into this package (as they are into
`@inspectorhub/field-ui`), so shared-ui is not published or installed
separately. Hosts that use the CSS token layer above must install
`@inspectorhub/field-ui` to resolve `@inspectorhub/field-ui/theme.css` (and
keep the `@source "../node_modules/@inspectorhub/field-ui/dist";` line above),
or omit those two lines and supply equivalent `ih-*` tokens themselves.
