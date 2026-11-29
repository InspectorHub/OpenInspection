import { useState, useEffect, useRef, useCallback } from "react";
import { useLoaderData, Link, useRouteError, useFetcher, useNavigate, useRevalidator } from "react-router";
import type { ShouldRevalidateFunctionArgs } from "react-router";
import type { Route } from "./+types/inspector-portal";
import { requireToken } from "~/lib/session.server";
import { createApi } from "~/lib/api-client.server";
import { formatInspectionDateTime } from "@core/field-ui/shared/format-date";
import type { PublishReadiness } from "@core/field-ui/shared/types";
import { PublishGateModal } from "@core/field-ui/components/editor/PublishGateModal";
import { useCapability, useDisplayTimeZone, useInspectionDateTimeFormat } from "~/hooks/useSessionContext";
import {
  deleteFacts,
  deriveBlockStates,
  formatCents,
  isReportShipped,
  latestPublishedAt,
  type HubPayload,
} from "~/lib/hub-blocks";
import { REPORT_STATUS, INSPECTION_STATUS, isReportPublished, humanizeStatus, statusTone } from "~/lib/status";
import { getEffectivePriceCents } from "../../server/lib/effective-price";
import { Breadcrumb } from "~/components/Breadcrumb";
import { RetractReportControl } from "~/components/inspector-portal/RetractReportControl";
import { PageHeader, Card, Pill, Button, Modal, buttonClasses, pendingProps, PENDING_CLASS, useActionLatch } from "@core/shared-ui";
import { useSubmitLatch } from "~/hooks/useSubmitLatch";
import DocumentsSection, {
  type DocumentItem,
  type DocumentCategory,
  type DocumentVisibility,
} from "~/components/DocumentsSection";
import { BlockHeading } from "~/components/inspector-portal/BlockHeading";
import { ClientSmsConsent } from "~/components/inspector-portal/ClientSmsConsent";
import { LifecycleCard } from "~/components/inspector-portal/LifecycleCard";
import { DeleteInspectionBlock } from "~/components/inspector-portal/DeleteInspectionBlock";
import { deleteInspectionViaApi } from "~/lib/inspection-delete.server";
import { SendAgreementModal, type SendAgreementPayload } from "~/components/agreements/SendAgreementModal";
import { SigningRequests } from "~/components/inspector-portal/SigningRequests";
import { StatutoryDeliverable } from "~/components/statutory/StatutoryDeliverable";
import { SignaturePad } from "@core/field-ui/components/SignaturePad";
import { RequestPaymentModal } from "~/components/inspector-portal/RequestPaymentModal";
import { PublishReportModal } from "~/components/inspector-portal/PublishReportModal";
import { createWebPublishReadiness } from "~/lib/field/web-publish-readiness";
import { CreateReinspectionModal } from "~/components/inspector-portal/CreateReinspectionModal";
import { PublishNotice, type PublishNoticeChoice } from "~/components/inspector-portal/PublishNotice";
import { PeopleEditor, type PersonRow } from "~/components/inspection/PeopleEditor";
import { RouteErrorNotice } from "~/components/RouteErrorNotice";
import { SendReportModal } from "~/components/inspection/SendReportModal";
import { SendSmsModal } from "~/components/inspection/SendSmsModal";
import { COURTESY_TRANSLATION_LOCALE } from "~/lib/courtesy-locale";
import {
  toActionResult, sendReportActionResult, deliveryActionResult, reinspectionDay,
  handlePersonAdd,
  handlePersonRemove,
  handlePersonResetAccess,
  handlePersonMakePrimary,
  handleReportLinkExpiry,
  handleSearchContacts,
  handleSendAgreement,
  handleInspectorSign,
} from "~/lib/inspector-portal-actions";
import {
  handleSaveOrder,
  handleServiceAdd,
  handleServicePrice,
  handleServiceRemove,
  handleUnlockReport,
  handleRelockReport,
  handleReportDelete,
  handleReportTranslation,
} from "~/lib/inspection-order-actions";
import {
  handleSaveSettings,
  handleSetCover,
  handleUploadCover,
  handleCropCover,
} from "~/lib/inspection-settings-actions";
import { loadInspectionSettings } from "~/lib/inspection-settings-loader.server";
import { InspectionSettingsCard } from "~/components/inspector-portal/InspectionSettingsCard";
import { ScheduleCard } from "~/components/inspector-portal/ScheduleCard";
import { ServicesCard, type CatalogService } from "~/components/inspector-portal/ServicesCard";
import { ReportsCard, type ReportRow } from "~/components/inspector-portal/ReportsCard";
import { VisitsCard } from "~/components/inspector-portal/VisitsCard";
import { loadVisits, handleVisitAdd, handleVisitStatus } from "~/lib/inspection-visits";
import { OrderDetailsCard } from "~/components/inspector-portal/OrderDetailsCard";
import { InvoiceCard } from "~/components/inspector-portal/InvoiceCard";
import { GateToggle } from "~/components/inspector-portal/GateToggle";
import { ReportGateUnlock } from "~/components/inspector-portal/ReportGateUnlock";
import { CommunicationSection } from "~/components/inspector-portal/CommunicationSection";
import { EntityAuditTrail } from "~/components/audit/EntityAuditTrail";
import { useHubPickers } from "~/hooks/useHubPickers";
import { versionDiffHref, type ReinspectCandidate, type ReportVersionRow } from "~/lib/inspector-portal-helpers";
import type { RestorableStatus } from "../../server/lib/inspection/cancel-restore";
import { canSendReportFor, hubAccess, mayActOnThisInspection, meAccessFromBody } from "~/lib/hub-access";
import { m } from "~/paraglide/messages";
import { getCloudflareEnv } from "~/lib/load-context";
import { useModalFetcher } from "~/hooks/useModalFetcher";
import { useEnsureHuman } from "~/components/OutboundVerification";

export function meta() {
  return [{ title: m.inspections_hub_meta_title() }];
}

/* ------------------------------------------------------------------ */
/*  Types                                                              */
/* ------------------------------------------------------------------ */

/**
 * The full `/api/inspections/{id}/hub` payload (Issue #111). `HubPayload`
 * (from hub-blocks.ts) types the status-derivation slice; this interface
 * extends it with the descriptive fields the six cards render. Field names
 * mirror InspectionHubSchema in server/lib/validations/inspection.schema.ts.
 */
interface HubData extends HubPayload {
  inspection: HubPayload["inspection"] & {
    id: string;
    propertyAddress: string;
    /** #23 — the client's preferred language, for the publish nudge. */
    clientLocale: string | null;
    /** #23 — whether this workspace may PRODUCE a courtesy translation. */
    courtesyTranslationEnabled: boolean;
    /** #506 — whether the inspector signature is auto-applied on publish; the hub publish dialog's auto-sign default. */
    autoSignOnPublish: boolean;
    // The order-wide gate's release record; null while still gated.
    unlockedAt: string | null;
    unlockedByName: string | null;
    unlockReason: string | null;
    date: string | null;
    inspectorId: string | null;
    templateId: string | null;
    // IA-95 — absent when the caller lacks the `inspectionFees` capability.
    // Optional here so the compiler forces every render
    // site to say what it shows instead of money.
    price?: number;
    paymentStatus: string;
    coverPhoto: string | null;
    createdAt: string | null;
    // Order facts the hub owns since the settings merge — they describe the
    // order, not the report, and used to be reachable only from the editor.
    closingDate: string | null;
    referenceNumber: string | null;
    referralSource: string | null;
    referredByContactId?: string | null;
    referredByName?: string | null;
    // reportStatus is inherited from HubPayload["inspection"] but listed here for clarity
  };
  tenantSlug: string;
  people: {
    inspector: { id: string; name: string | null; email: string; phone: string | null } | null;
    client: { name: string; email: string | null; phone: string | null } | null;
    buyerAgents: PeopleAgent[];
    listingAgents: PeopleAgent[];
  };
  services: Array<{
    id: string;
    serviceId: string;
    name: string;
    // IA-95 — all three absent without the `inspectionFees` capability; the line
    // itself (what was sold) is still legitimately visible.
    priceCents?: number;
    priceSnapshot?: number;
    priceOverride?: number | null;
  }>;
  agreements: Array<{ id: string; name: string }>;
  // One order, several deliverables. Optional so an older payload still renders.
  reports?: ReportRow[];
  communication?: { delivered: number; needsAttention: number; unread: number; rulesActive: number };
  /** A paid booking deposit still held against the order (display only); absent without the companyFinance capability. */
  heldDeposit?: { amountCents: number; paidAt: string } | null | undefined;
  /** Net money already received against what the client is billed; absent without the companyFinance capability. */
  receivedCents?: number | undefined;
  /** Server-decided facts for the cancel and restore controls (a yes/no and a status, never an amount). */
  lifecycle: { moneyCollected: boolean; statusBeforeCancel: RestorableStatus | null; mayDelete: boolean };
}

interface PeopleAgent {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  agency: string | null;
}

/* ------------------------------------------------------------------ */
/*  Loader                                                             */
/* ------------------------------------------------------------------ */

export async function loader({ request, params, context }: Route.LoaderArgs) {
  const token = await requireToken(context, request);
  const id = params.id;
  const api = createApi(context, { token });

  // ── ONE WAVE ────────────────────────────────────────────────────────────
  // Every read below is started here, before anything is awaited, so the
  // page's reads overlap instead of queueing behind each other.
  //
  // They used to be a chain of fifteen separate `await`s. Measured 2026-09-07
  // against a real render: only the hub and session/context overlapped, and the
  // remaining THIRTEEN endpoints ran strictly one after another, each waiting
  // for the last -- about 86ms of the render's 156ms of database time spent
  // walking them single file. Every one of those calls re-enters the API in
  // process and does its own queries, so the cost multiplies on a remote D1
  // where each is a network round trip.
  //
  // Only three reads genuinely depend on the hub payload, and they are issued
  // in the second wave further down. Everything here depends on nothing but
  // `id`, so it starts now.
  //
  // Each read keeps the exact fallback it had when it was sequential, inside
  // its own closure: a rejected read must not take the page down, and a promise
  // started here that nobody awaits until later must already carry its own
  // `.catch()` -- otherwise a hub 404 (which throws below) would surface these
  // as unhandled rejections.
  const hubP = api.inspections[":id"].hub.$get({ param: { id } });

  // Track L (E) — client SMS consent status for the People card. Best-effort:
  // a failure degrades to "none" (the attest affordance still renders).
  const consentP = (async (): Promise<"granted" | "revoked" | "none"> => {
    const r = await api.smsAdmin.sms.consent.$get({ query: { inspectionId: id } }).catch(() => null);
    return r && r.ok
      ? (((await r.json()) as { data?: { consent?: "granted" | "revoked" | "none" } }).data?.consent ?? "none")
      : "none";
  })();

  // Publish comes from the server's capability set (see publishCapFromMe for
  // the full story); isAdmin stays role-derived — the coarse tier is a
  // different question from a capability and has no override.
  // The raw role travels too: the Visits card decides its verbs through ONE
  // function (`visitActions`) that takes a role, so the page cannot grow a
  // second, divergent opinion about who may record lab results.
  const meP = (async () => {
    const meGet = api.auth?.me?.$get as unknown as ((args?: unknown) => Promise<Response>) | undefined;
    const meRes = meGet ? await meGet().catch(() => null) : null;
    return meAccessFromBody(meRes && meRes.ok ? ((await meRes.json().catch(() => ({}))) as Parameters<typeof meAccessFromBody>[0]) : null);
  })();

  // Plan 1B Task 5 — editable People section: every contact/role pairing on
  // the inspection via inspection_people (Task 3). Best-effort: `people`
  // degrades to [] on failure (the card still renders, just empty). The role
  // profiles for the "add person" picker load on first use (resources/hub-pickers).
  // Optional-chained (mirrors the `meGet` lookup
  // above) so a narrower mocked api-client in unit tests degrades cleanly
  // instead of throwing on a missing property.
  const peopleP = (async (): Promise<PersonRow[]> => {
    const peopleGet = api.inspections?.[":id"]?.people?.$get as unknown as
      | ((args: { param: { id: string } }) => Promise<Response>)
      | undefined;
    const r = peopleGet ? await peopleGet({ param: { id } }).catch(() => null) : null;
    return r && r.ok ? (((await r.json()) as { data?: PersonRow[] }).data ?? []) : [];
  })();

  // Inspector documents (unified portal section ⑦). The inspector document
  // routes are not in the typed client, so fetch the list directly via the
  // in-process API binding, forwarding the request cookie for auth. Best-effort:
  // a non-OK response degrades to an empty list.
  const documentsP = (async (): Promise<DocumentItem[]> => {
    try {
      const apiWorker = getCloudflareEnv(context).API_WORKER;
      const docsRes = await (apiWorker?.fetch ?? fetch)(
        new Request(`https://internal/api/inspections/${id}/documents`, {
          headers: { cookie: request.headers.get("cookie") ?? "" },
        }),
      );
      if (docsRes.ok) {
        return (((await docsRes.json()) as { data?: DocumentItem[] }).data ?? []) as DocumentItem[];
      }
    } catch {
      // Best-effort: fail open to empty list
    }
    return [];
  })();

  // The Services card's "Add service" picker and the visit suggestions read the
  // service catalogue, so it stays here. The other three lists that only feed
  // pickers (the Schedule card's inspectors, the add-person dialog's role
  // profiles, Order details' referral sources) load on first use through
  // `useHubPickers` / resources/hub-pickers.
  // `defaultEventTypeSlugs` rides along: it is what makes the Visits card's add
  // picker propose a radon test's drop-off AND its pickup instead of asking the
  // user to remember that a radon job is two visits.
  const catalogP = (async () => {
    const g = api.services?.index?.$get as unknown as ((args?: unknown) => Promise<Response>) | undefined;
    const r = g ? await g({}).catch(() => null) : null;
    return r && r.ok
      ? (((await r.json()) as {
          data?: Array<{ id: string; name: string; price: number; active?: boolean; defaultEventTypeSlugs?: string[] | null }>;
        }).data ?? []).filter((sv) => sv.active !== false)
      : [];
  })();

  // IA-40 — published report versions for the Report card's Versions list.
  // Best-effort and unconditional (mirrors the people/consent fetches above): an
  // inspection that was published then unpublished still carries its version
  // history, and that history drives both the diff links and whether the next
  // publish is an amendment. Degrades to an empty list on any failure.
  const versionsP = (async (): Promise<ReportVersionRow[]> => {
    const g = api.inspections?.[":id"]?.versions?.$get as unknown as
      | ((args: { param: { id: string } }) => Promise<Response>)
      | undefined;
    const r = g ? await g({ param: { id } }).catch(() => null) : null;
    return r && r.ok
      ? (((await r.json()) as { data?: { versions?: ReportVersionRow[] } }).data?.versions ?? [])
      : [];
  })();

  // Its own read rather than a hub field: the hub is this page's ONE aggregate
  // round trip, and this answer depends on what the deployment publishes rather
  // than on the inspection alone. Best-effort — a failure leaves the control
  // absent, the ordinary case rather than a broken one.
  //
  // `.catch()` alone did not deliver what that promises: it handles a REJECTED
  // promise, and `api.inspections[":id"]["statutory-form"].$get` throws
  // SYNCHRONOUSLY when any link in that chain is absent. Both failures are LOUD
  // now and only the RENDERING degrades — a silent degrade is indistinguishable
  // from "this deployment publishes no forms", which is how a 500 here hid
  // behind a control that simply never appeared.
  const statutoryP = (async (): Promise<{
    available: boolean; formTitle?: string; revision?: string; effectiveDate?: string; notice?: string;
  }> => {
    try {
      const sRes = await api.inspections[":id"]["statutory-form"].$get({ param: { id } });
      if (sRes.ok) {
        const sBody = (await sRes.json()) as { data?: { available: boolean; formTitle?: string; revision?: string; effectiveDate?: string; notice?: string } };
        return sBody.data ?? { available: false };
      }
      console.error("[statutory-offer] failed", sRes.status, await sRes.text().catch(() => ""));
    } catch (cause) {
      console.error("[statutory-offer] could not be requested at all", cause);
    }
    return { available: false };
  })();

  // #529 — the Settings card's read, done here so the card renders from loader
  // data instead of a client fetch on mount (a browser fetch from the hub would
  // break the hub's hermetic web-unit tests and flash a skeleton on every
  // visit). Best-effort like the other first-wave reads: a failure answers the
  // empty shape and the card offers a retry.
  const settingsP = loadInspectionSettings(api, id);

  // One aggregate round trip drives the whole page (Task 1's hub endpoint).
  // Awaited first because it is the gate: a non-OK response goes to the
  // ErrorBoundary with an actionable status rather than rendering a blank page.
  // res.status is typed to the success code by the hono client; read the real
  // value as a number.
  const res = await hubP;
  if (!res.ok) {
    throw new Response("Inspection not found", {
      status: (res.status as number) === 403 ? 403 : 404,
    });
  }
  const body = await res.json();
  const hub = ((body as Record<string, unknown>).data ?? {}) as unknown as HubData;

  // loader-budget-allow: eight independent reads, all consumed by the first paint (consent, identity, people, documents, catalogue, versions, statutory form, settings); splitting them would add a sequential round trip
  const [
    smsConsent, me, people, documents, catalogRows, versions, statutoryForm, settings,
  ] = await Promise.all([
    consentP, meP, peopleP, documentsP, catalogP, versionsP, statutoryP, settingsP,
  ]);

  const { canPublishCap, canViewCommunication, scheduleOthers, userId, role, isAdmin } = me;
  const serviceCatalog: CatalogService[] = catalogRows.map((sv) => ({ id: sv.id, name: sv.name, price: sv.price }));

  // ── SECOND WAVE ─────────────────────────────────────────────────────────
  // The only three reads that genuinely need something from the first: two
  // read hub fields to decide whether to run at all, and `loadVisits` needs
  // both the hub's service ids and the service catalogue.
  const [reinspectCandidates, translationByReport, visitData] = await Promise.all([
    // #119 Task 6 — re-inspection candidates for the "Create re-inspection"
    // modal. Only meaningful off a PUBLISHED baseline (reportStatus=published),
    // so we fetch them only then. Best-effort: a failure degrades to an empty list.
    (async (): Promise<ReinspectCandidate[]> => {
      if (!isReportPublished(hub.inspection?.reportStatus)) return [];
      const candRes = await api.inspections[":id"]["reinspect-candidates"]
        .$get({ param: { id } })
        .catch(() => null);
      if (!candRes || !candRes.ok) return [];
      const candBody = (await candRes.json()) as { data?: { candidates?: ReinspectCandidate[] } };
      return candBody.data?.candidates ?? [];
    })(),

    // #23 — per-report translation state. Its own read rather than a hub field:
    // it costs a content hash PER REPORT, and the hub is the page's one aggregate
    // round trip. Best-effort — a failure leaves each row's state undefined, and
    // the card renders nothing rather than guessing.
    (async (): Promise<Map<string, "none" | "live" | "withheld"> | null> => {
      if (!(hub.inspection?.courtesyTranslationEnabled || (hub.reports?.length ?? 0) > 0)) return null;
      const tRes = await api.inspections[":id"]["report-translation"]
        .$get({ param: { id }, query: {} })
        .catch(() => null);
      if (!tRes || !tRes.ok) return null;
      const tBody = (await tRes.json()) as {
        data?: { reports?: Array<{ reportId: string; state: "none" | "live" | "withheld" }> };
      };
      return new Map((tBody.data?.reports ?? []).map((r) => [r.reportId, r.state]));
    })(),

    // The visits that make up the job (`inspection_events`), the tenant's
    // visit-type catalogue and the types this order's services imply. See
    // `~/lib/inspection-visits` for why all three hang off `api.events`.
    loadVisits(
      api,
      id,
      new Set((hub.services ?? []).map((sv) => sv.serviceId)),
      catalogRows,
    ),
  ]);

  if (translationByReport) {
    hub.reports = (hub.reports ?? []).map((r) => ({ ...r, translationState: translationByReport.get(r.id) }));
  }
  const { visits, visitTypes, suggestedTypeIds } = visitData;

  return {
    hub, smsConsent, reinspectCandidates, canPublishCap, canViewCommunication, scheduleOthers, userId, documents, people, isAdmin, versions,
    serviceCatalog, visits, visitTypes, suggestedTypeIds, role, statutoryForm, settings,
  };
}

/* ------------------------------------------------------------------ */
/*  Action — intent dispatch (mirrors dashboard.tsx)                   */
/* ------------------------------------------------------------------ */

/** After a delete that worked this page's loader would answer "not found" and replace the page with an error; everything else refreshes as usual. */
export function shouldRevalidate({ formData, actionResult, defaultShouldRevalidate }: ShouldRevalidateFunctionArgs) {
  const deleted = formData?.get("intent") === "delete" && (actionResult as { ok?: boolean } | undefined)?.ok === true;
  return deleted ? false : defaultShouldRevalidate;
}

export async function action({ request, params, context }: Route.ActionArgs) {
  const token = await requireToken(context, request);
  const id = params.id;
  const formData = await request.formData();
  const intent = formData.get("intent");
  const api = createApi(context, { token });

  // `complete` is not on the typed client (like submit/return/unpublish).
  // One helper for both callers — the publish branch's "Mark complete and
  // publish" and the lifecycle button's own intent — so the untyped cast
  // lives in one place, not one per branch.
  const completeEndpoint = () =>
    (
      api.inspections[":id"] as unknown as {
        complete: { $post: (args: { param: { id: string } }) => Promise<Response> };
      }
    ).complete.$post({ param: { id } });

  // IA-65 — signing requests live on the inspection now; both intents keep
  // their bodies in inspector-portal-actions beside the People intents.
  if (intent === "delete") return deleteInspectionViaApi(api, id);
  if (intent === "send-agreement") return handleSendAgreement(api, id, formData);
  if (intent === "inspector-sign") return handleInspectorSign(api, formData);

  // IA-87 + settings merge — the order facts. `save-order` is one intent behind
  // the schedule modal, the order-details modal, the base-price modal and the
  // two delivery-gate switches: they all PATCH the same row.
  if (intent === "save-order") return handleSaveOrder(api, id, formData);

  // #529 — the report settings (template, required defect fields, appearance
  // profile, cover photo) moved here from the report editor's settings sheet.
  // Same PATCH row, own allow-list: see inspection-settings-actions.
  if (intent === "save-settings") return handleSaveSettings(api, id, formData);
  if (intent === "set-cover") return handleSetCover(api, id, formData);
  if (intent === "upload-cover") return handleUploadCover(api, id, formData);
  if (intent === "crop-cover") return handleCropCover(api, id, formData);
  if (intent === "service-add") return handleServiceAdd(api, id, formData);
  if (intent === "service-price") return handleServicePrice(api, id, formData);
  if (intent === "service-remove") return handleServiceRemove(api, id, formData);
  if (intent === "report-delete") return handleReportDelete(api, id, formData);
  if (intent === "report-translation") return handleReportTranslation(api, id, formData);
  if (intent === "unlock-report") return handleUnlockReport(api, id, formData);
  if (intent === "relock-report") return handleRelockReport(api, id);

  // The visits that make up the job. Both endpoints already existed with no
  // caller — `inspection_events` shipped with an API, an automation trigger per
  // transition, and no frontend at all, which is why production holds no rows.
  if (intent === "visit-add") return handleVisitAdd(api, id, formData);
  if (intent === "visit-status") return handleVisitStatus(api, formData);

  if (intent === "request-payment") {
    const res = await api.invoices["request-payment"].$post({
      json: { inspectionId: id },
    });
    return toActionResult(res, "request-payment", m.inspections_hub_error_request_payment());
  }

  if (intent === "attest-sms") {
    // Track L (E) — inspector attestation that the client agreed to receive texts.
    const res = await api.smsAdmin.sms.attest.$post({ json: { inspectionId: id } });
    return toActionResult(res, "attest-sms", m.inspections_hub_error_attest_sms());
  }

  if (intent === "publish") {
    // #506 — "Mark complete and publish": fire complete first — idempotent and
    // non-blocking, so a failure there never stops the publish that follows.
    // Mirrors the editor action, which does the same before its publish.
    if (formData.get("markComplete") === "true") {
      await completeEndpoint().catch(() => undefined);
    }
    // #506 — AUTO-SIGN IS SET HERE, AND AWAITED, because the publish handler
    // decides whether to sign by re-reading the inspection row. Mirrors the
    // editor action: the checkbox used to fire alongside the publish, so the
    // two raced. Unlike the editor, the hub modal's box is an ordinary
    // unchecked-by-default checkbox, so an unticked publish sends no field
    // at all — the PATCH therefore always runs, writing the box's state
    // (ticked or not) rather than only its "on" case, so unticking means
    // "do not sign". A refused write stops the publish: it would otherwise
    // sign (or not) by the OLD flag.
    const savedAutoSign = await api.inspections[":id"].$patch({
      param: { id },
      json: { autoSignOnPublish: formData.get("autoSignOnPublish") === "on" },
    });
    if (!savedAutoSign.ok) {
      return await toActionResult(
        savedAutoSign,
        "publish",
        "Couldn't save the signing preference, so the report was not published.",
      );
    }
    // theme: the editor's PublishModal posts no `theme`, so it rides the
    // schema default ('modern'). We send the same value explicitly here —
    // the hub deliberately renders NO theme picker (YAGNI), matching the
    // editor's effective tenant default.
    // summary: IA-40 — for an amendment (a re-publish, versionNumber > 1) the
    // inspector describes what changed; the server records it on the frozen
    // report_versions row (snapshotOnPublish already accepts it). Empty → omit
    // so a first publish rides the server default.
    const summary = String(formData.get("summary") ?? "").trim();
    const translateTo = String(formData.get("translateTo") ?? "").trim();
    const res = await api.inspections[":id"].publish.$post({
      param: { id },
      json: {
        theme: "modern",
        // #506 — the gate checkboxes are gone from the modal: the server
        // ignores requireSignature/requirePayment on publish (they are
        // accepted but not used), and the gates are set by GateToggle on
        // the hub card. Posting them here would revive a dead control.
        ...(summary ? { summary } : {}),
        // #484 — the republish notice choice, mirroring the editor's
        // PublishModal: only the modal's amendment checkbox posts this, and
        // only when ticked. The server honours it on amendments only (a
        // first publish, and a republish after a retract, ignore it), so
        // omitting it when unticked rides the default false.
        ...(formData.get("notifyClient") === "on" ? { notifyClient: true } : {}),
        // #23 — a LOCALE or nothing. Absent is the default and means no; a
        // failure to produce one never fails the publish.
        ...(translateTo ? { translateTo } : {}),
      },
    });
    // F79 — nothing about WHO was emailed travels back, because this form does
    // not know. Delivery is the workspace's automation rules' decision; the one
    // choice the publisher has is `notifyClient` on an amendment, which only
    // decides whether the `report.amended` rules fire at all. `PublishNotice`
    // confirms the publish and names that authority, which is all either side
    // can honestly say.
    return await toActionResult(res, "publish", m.inspections_hub_error_publish());
  }

  if (intent === "submit") {
    const submitApi = api.inspections[":id"] as unknown as {
      submit: { $post: (args: { param: { id: string } }) => Promise<Response> };
    };
    const res = await submitApi.submit.$post({ param: { id } });
    return toActionResult(res, "submit", m.inspections_hub_error_submit());
  }

  if (intent === "return") {
    const returnApi = api.inspections[":id"] as unknown as {
      return: { $post: (args: { param: { id: string } }) => Promise<Response> };
    };
    const res = await returnApi.return.$post({ param: { id } });
    return toActionResult(res, "return", m.inspections_hub_error_return());
  }

  if (intent === "unpublish") {
    const unpublishApi = api.inspections[":id"] as unknown as {
      unpublish: { $post: (args: { param: { id: string } }) => Promise<Response> };
    };
    const res = await unpublishApi.unpublish.$post({ param: { id } });
    return toActionResult(res, "unpublish", m.inspections_hub_error_unpublish());
  }

  if (intent === "complete") {
    const res = await completeEndpoint();
    return toActionResult(res, "complete", m.inspections_hub_lifecycle_error());
  }

  if (intent === "create-reinspection") {
    // #119 Task 6 — carry the checked baseline items forward into a new
    // re-inspection. The form submits one `selectedItemIds` value per checked
    // box; the endpoint 400s if the baseline isn't published.
    const selectedItemIds = formData
      .getAll("selectedItemIds")
      .map((v) => String(v))
      .filter((v) => v.length > 0);
    if (selectedItemIds.length === 0) {
      return {
        ok: false,
        intent: "create-reinspection" as const,
        error: m.inspections_hub_error_reinspect_no_items(),
        newId: undefined,
      };
    }
    const res = await api.inspections[":id"].reinspect.$post({
      param: { id },
      json: { selectedItemIds, ...reinspectionDay(formData) },
    });
    if (!res.ok) {
      const err = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
      return {
        ok: false,
        intent: "create-reinspection" as const,
        error: err?.error?.message ?? m.inspections_hub_error_reinspect(),
        newId: undefined,
      };
    }
    const created = (await res.json()) as { data?: { id?: string } };
    return {
      ok: true,
      intent: "create-reinspection" as const,
      error: undefined,
      newId: created.data?.id,
    };
  }

  // Plan 1B Task 5 — People editor intents. Handlers live in
  // inspector-portal-actions.ts (same extraction convention as toActionResult
  // above) — person-add's inline-create-then-link path and search-contacts'
  // response mapping are long enough to keep this dispatcher scannable.
  if (intent === "person-add") return handlePersonAdd(api, id, formData);
  if (intent === "person-remove") return handlePersonRemove(api, id, formData);
  // IA-36 — the report-link verbs that live on the People card.
  if (intent === "person-reset-access") return handlePersonResetAccess(api, id, formData);
  if (intent === "person-make-primary") return handlePersonMakePrimary(api, id, formData);
  if (intent === "report-link-expiry") return handleReportLinkExpiry(api, id, formData);
  if (intent === "search-contacts") return handleSearchContacts(api, formData);

  // Spec 2 Task 7 — "Send report" modal. Recipients/channels arrive as JSON
  // strings (SendReportModal's hidden fields) mirroring the endpoint's own
  // body shape (server/lib/validations/send-report.schema.ts).
  if (intent === "send-report") {
    const recipients = JSON.parse(String(formData.get("recipients") ?? "[]"));
    const channels = JSON.parse(String(formData.get("channels") ?? '["email"]'));
    const res = await api.inspections[":id"]["send-report-pdf"].$post({
      param: { id },
      json: { recipients, channels },
    });
    return sendReportActionResult(res);
  }

  // Communication A3.4 — manual SMS via the shared TCPA core. Recipients are
  // contactId+roleKey only (no free-typed numbers).
  if (intent === "send-sms") {
    const recipients = JSON.parse(String(formData.get("recipients") ?? "[]"));
    const res = await api.inspections[":id"]["send-sms"].$post({
      param: { id },
      json: { recipients },
    });
    return deliveryActionResult(res, "send-sms", m.inspections_hub_error_send_sms());
  }

  return { ok: false, intent: undefined, error: m.inspections_hub_error_unknown_action() };
}

/* ------------------------------------------------------------------ */
/*  Report action matrix (pure — testable)                            */
/* ------------------------------------------------------------------ */

/**
 * Report action buttons for the current user's capabilities and report status.
 * The order lifecycle is deliberately not an input: it tracks the job, not the
 * report, and gating on it here left the card empty for every inspection that
 * was never marked completed. Returns an ordered array of action identifiers.
 *
 * `editingAgain` — a published report reopened with "Edit and republish" — is
 * an amendment in progress, not a finished one: the inspector is mid-correction
 * and the hub offers the same Publish the editor does, opening the same modal
 * with the same notify-client choice (#484). Without it, the amendment could
 * only leave through the editor, and the hub's checkbox was unreachable.
 */
export function reportActions(
  caps: { publish: boolean; edit: boolean },
  reportStatus: string,
  editingAgain = false,
): Array<'submit' | 'publish' | 'return' | 'unpublish'> {
  if (reportStatus === REPORT_STATUS.PUBLISHED) {
    return caps.publish ? (editingAgain ? ['publish', 'unpublish'] : ['unpublish']) : [];
  }
  if (reportStatus === REPORT_STATUS.SUBMITTED) return caps.publish ? ['publish', 'return'] : [];
  // in_progress (or unknown). Submitting for review writes to the report, so it needs the same access the report editor does.
  if (caps.publish) return ['publish'];
  return caps.edit ? ['submit'] : [];
}

/**
 * Publish pre-flight verdict (review item 1): whether the readiness the hub
 * fetched on demand should open the gate modal instead of the publish dialog.
 * Null — the check could not be made — falls through to publish, so a flaky
 * pre-flight never blocks the act. The editor's handlePublishClick reads the
 * same verdict.
 */
export function shouldShowPublishGate(readiness: PublishReadiness | null): boolean {
  return readiness !== null && (!readiness.ready || (readiness.warningDefects?.length ?? 0) > 0);
}

/* ------------------------------------------------------------------ */
/*  Page component                                                     */
/* ------------------------------------------------------------------ */

export default function InspectionHubPage() {
  const {
    hub, smsConsent, reinspectCandidates, canPublishCap, canViewCommunication, scheduleOthers, userId, documents, people, isAdmin, versions,
    serviceCatalog, visits, visitTypes, suggestedTypeIds, role, statutoryForm, settings,
  } = useLoaderData<typeof loader>();
  // The picker lists (inspectors, role profiles, referral sources) load on first
  // use of the control that needs them, not with the page.
  const pickers = useHubPickers();
  // `peopleCard` is the read-only getPeopleCard() projection (client/agents/
  // inspector — still used for the header meta line + modal default emails);
  // `people` (destructured above) is the Task 3 editable inspection_people
  // list PeopleEditor renders. Two different shapes, hence the rename here.
  const { inspection, people: peopleCard, services, tenantSlug } = hub;
  const displayTz = useDisplayTimeZone();
  const fmt = useInspectionDateTimeFormat();
  const blocks = deriveBlockStates(hub);
  // Office staff run the booking, not the inspection: the order controls stay, the inspector's own ones stand down (~/lib/hub-access).
  const viewer = { isAdmin, scheduleOthers, userId, canPublishCap, role };
  const mayAct = mayActOnThisInspection(viewer, inspection.inspectorId);
  const canSendReport = canSendReportFor(viewer, inspection.inspectorId);
  const access = hubAccess({ role, status: inspection.status, reportStatus: inspection.reportStatus, mayAct, ...hub.lifecycle });
  const { canEditOrder } = access;
  const canEditReports = useCapability("editReports");
  const navigate = useNavigate();
  const revalidator = useRevalidator();

  // Documents (unified portal section ⑦) — client-side upload/delete against the
  // authed inspector document routes (same-origin → the JWT cookie auto-sends),
  // then revalidate the loader to refresh the list.
  const [docUploading, setDocUploading] = useState(false);
  const [docError, setDocError] = useState<string | null>(null);
  // Same-frame guards: `docUploading` only lands after a render, so two drops in one frame would store the file
  // twice; and a second delete of the same document answers 404, which would show a false "delete failed".
  const docUploadLatch = useActionLatch(docUploading);
  const docDeleteInFlight = useRef(new Set<string>());

  const onDocUpload = async (
    file: File,
    opts: { category: DocumentCategory; visibility: DocumentVisibility; label?: string },
  ) => {
    setDocError(null);
    setDocUploading(true);
    try {
      const qs = new URLSearchParams({
        filename: file.name,
        category: opts.category,
        visibility: opts.visibility,
        ...(opts.label ? { label: opts.label } : {}),
      });
      const res = await fetch(`/api/inspections/${inspection.id}/documents?${qs}`, {
        method: "PUT",
        headers: {
          "content-type": file.type || "application/octet-stream",
          "content-length": String(file.size),
        },
        body: file,
      });
      if (!res.ok) {
        setDocError(m.inspections_hub_doc_upload_failed());
        return;
      }
      revalidator.revalidate();
    } catch {
      setDocError(m.inspections_hub_doc_upload_failed());
    } finally {
      setDocUploading(false);
    }
  };

  const onDocDelete = async (docId: string) => {
    if (docDeleteInFlight.current.has(docId)) return;
    docDeleteInFlight.current.add(docId);
    setDocError(null);
    try {
      const res = await fetch(`/api/inspections/${inspection.id}/documents/${docId}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        setDocError(m.inspections_hub_doc_delete_failed());
        return;
      }
      revalidator.revalidate();
    } catch {
      setDocError(m.inspections_hub_doc_delete_failed());
    } finally {
      docDeleteInFlight.current.delete(docId);
    }
  };

  // Track L (E) — SMS consent attestation. Dedicated fetcher (never share).
  const attestSms = useFetcher<typeof action>();
  const attesting = attestSms.state !== "idle";

  // Each mutation gets its own dedicated fetcher (B-17: never share fetchers
  // between mutations) and a modal that auto-closes on success — the loader
  // revalidation then refreshes the affected block. `useModalFetcher` collapses
  // that shared open-state + fetcher + error + close-on-success pattern.
  //  - send-agreement → refreshes agreementRequests
  //  - request-payment → refreshes the invoice block
  //  - publish → flips the Report card to Published + reveals the header link
  const agreementModal = useModalFetcher<typeof action>("send-agreement");
  const paymentModal = useModalFetcher<typeof action>("request-payment");
  const publishModal = useModalFetcher<typeof action>("publish");

  // Publish pre-flight (review item 1): the hub used to show only a count of
  // blocking defects — its payload carries { ready, blockingCount }. Before
  // opening the publish dialog, ask the same readiness endpoint the editor
  // calls, on demand; when defects block (or warn), show the editor's
  // PublishGateModal with the list instead.
  const [gateReadiness, setGateReadiness] = useState<PublishReadiness | null>(null);
  const [gateOpen, setGateOpen] = useState(false);
  const handlePublishClick = useCallback(async () => {
    const readiness = await createWebPublishReadiness().check(inspection.id);
    if (shouldShowPublishGate(readiness)) {
      setGateReadiness(readiness);
      setGateOpen(true);
      return;
    }
    publishModal.setOpen(true);
  }, [inspection.id, publishModal]);

  // IA-65 — signer management on the inspection. The send modal serializes its
  // signer rows into the action; the pre-sign modal is keyed by envelope id
  // (which row's "Sign now" was pressed) and closes itself on success.
  const ensureHuman = useEnsureHuman();
  // Same-frame guards: a repeat would email every signer a second signing request (send-agreement) or append a
  // second `agreement.inspector_signed` row to the e-sign audit log (inspector-sign), and the modal's `busy` only
  // lands after a render.
  const agreementLatch = useActionLatch(agreementModal.busy);
  const submitSendAgreement = async (payload: SendAgreementPayload) => {
    if (!(await ensureHuman())) return;
    agreementLatch(() => agreementModal.fetcher.submit(
      {
        intent: "send-agreement",
        agreementId: payload.agreementId,
        completionPolicy: payload.completionPolicy,
        signers: JSON.stringify(payload.signers),
      },
      { method: "post" },
    ));
  };

  const [preSigningId, setPreSigningId] = useState<string | null>(null);
  const preSignModal = useModalFetcher<typeof action>("inspector-sign");
  const preSignLatch = useActionLatch(preSignModal.busy);
  const submitPreSignature = (dataUri: string) => {
    preSignLatch(() => preSignModal.fetcher.submit(
      { intent: "inspector-sign", envelopeId: preSigningId ?? "", signatureBase64: dataUri },
      { method: "post" },
    ));
  };
  useEffect(() => {
    if (preSignModal.succeeded) setPreSigningId(null);
  }, [preSignModal.succeeded]);

  // Submit / return / unpublish — dedicated fetchers (B-17: never share).
  const submitReport = useFetcher<typeof action>();
  const returnReport = useFetcher<typeof action>();
  const submittingReport = submitReport.state !== "idle";
  const returningReport = returnReport.state !== "idle";
  const latchSubmit = useSubmitLatch(submitReport.state), latchReturn = useSubmitLatch(returnReport.state);

  // Create-re-inspection modal — its own dedicated fetcher (B-17). Only
  // published baselines can re-inspect. Unlike the other modals it does NOT
  // auto-close on success: the effect below navigates to the new inspection's
  // editor instead (mirrors the app's create-then-navigate flow).
  // "Send report" modal (Spec 2 Task 7) — its own dedicated fetcher (B-17:
  // never share fetchers between mutations) and a local open flag; the modal
  // component itself derives submitting/error/auto-close from the fetcher.
  const [sendReportOpen, setSendReportOpen] = useState(false);
  // Bumped by the Send report dialog's "Add person" button; PeopleEditor opens its own dialog on each change.
  const [addPersonSignal, setAddPersonSignal] = useState(0);
  const sendReportFetcher = useFetcher<typeof action>();
  const [sendSmsOpen, setSendSmsOpen] = useState(false);
  const sendSmsFetcher = useFetcher<typeof action>();

  const reinspectModal = useModalFetcher<typeof action>("create-reinspection", { closeOnSuccess: false });
  const createReinspection = reinspectModal.fetcher;
  useEffect(() => {
    if (
      createReinspection.state === "idle" &&
      createReinspection.data?.intent === "create-reinspection" &&
      createReinspection.data.ok &&
      createReinspection.data.newId
    ) {
      const newId = createReinspection.data.newId;
      reinspectModal.setOpen(false);
      // Mirror the new-inspection wizard: a freshly created draft lands in the
      // editor so the inspector can start filling out the carried-forward items.
      navigate(`/inspections/${newId}/edit`);
    }
  }, [createReinspection.state, createReinspection.data, navigate]);

  // Shipped-to-client: gates the header "View report" link and the card body.
  const reportShipped = isReportShipped(hub);
  // A published report open for "Edit and republish": clients still read its latest version (its version count is that number).
  const primaryReport = hub.reports?.find((r) => r.kind === "primary");
  const primaryEditingAgain = reportShipped && primaryReport?.editingAgain === true;

  // When the report was last published. The Report card states this instead of
  // claiming a delivery nothing here records.
  const publishedAt = latestPublishedAt(versions);

  // Post-publish confirmation. `succeeded` is already this intent's own success
  // (`useModalFetcher` checks `data.intent === "publish" && data.ok`), so no
  // payload field has to be probed to discriminate it. PublishNotice owns the
  // dismissal.
  const publishNotice = publishModal.succeeded;

  // Item 3 — what the last publish submit chose, snapshotted by the modal at
  // submit time (see PublishReportModal.onPublishSubmit). The banner reads
  // this, not the live report state: after the publish the report is
  // published again and `primaryEditingAgain` is false.
  const [lastPublishNotice, setLastPublishNotice] = useState<PublishNoticeChoice | null>(null);

  // `publish` is the user's permission; the report's own eligibility lives in
  // canPublish, which reportShipped above reads.
  const reportActionList = reportActions({ publish: canPublishCap && access.canAct, edit: canEditReports }, inspection.reportStatus, primaryEditingAgain);

  // IA-40 — when a version already exists, the next publish increments to
  // versionNumber > 1 (an amendment), so the publish modal asks what changed.
  const nextPublishIsAmendment = versions.length > 0;

  // Incomplete content: drives the count line, the "resolve" link, and whether
  // the action row has anything to hold.
  const reportBlockersPending =
    inspection.reportStatus === REPORT_STATUS.IN_PROGRESS &&
    !hub.publishReadiness.ready &&
    hub.publishReadiness.blockingCount > 0;

  // IA-95 — the server redacts money when the caller lacks the matching money
  // capability, so ABSENCE is the signal. We deliberately do NOT ship a second
  // copy of the capability to the client to branch on: a client-side flag can
  // disagree with what the server actually sent, whereas absence cannot — it IS
  // what was sent. One source of truth, and it is the payload.
  const canSeeMoney = inspection.price !== undefined;

  // Invoice amount the SERVER will request — same money authority chain as the
  // endpoint (invoice > Σ services > inspections.price). Drives the modal amount
  // and the card's headline figure. Undefined when money is redacted.
  const invoiceAmountCents = canSeeMoney
    ? getEffectivePriceCents({
        invoiceAmountCents: hub.invoice?.amountCents ?? null,
        serviceLines: services.map((s) => ({ priceSnapshot: s.priceCents ?? 0 })),
        inspectionPriceCents: inspection.price ?? 0,
      })
    : undefined;
  // What a request would ask for: the billed total minus money already received (the
  // server's ledger figure). Undefined whenever either side is redacted.
  const requestableCents =
    invoiceAmountCents !== undefined && typeof hub.receivedCents === "number"
      ? Math.max(0, invoiceAmountCents - hub.receivedCents)
      : undefined;
  const invoicePaid = hub.invoice?.status === "paid";
  // "sent" and "partial" both mean the request has gone out — show resend + link.
  const invoiceSent = hub.invoice?.status === "sent" || hub.invoice?.status === "partial";

  return (
    // The page shell (width, gutters) belongs to the auth layout this route now
    // renders inside — it was duplicated here, verbatim, from the days when the
    // hub stood outside it without the workspace nav.
    <div className="space-y-ih-list">
      {/* Breadcrumb — Inspections > this inspection */}
      <Breadcrumb
        items={[
          { label: m.inspections_hub_breadcrumb_inspections(), href: "/inspections" },
          { label: inspection.propertyAddress || m.inspections_hub_untitled() },
        ]}
      />

      {/* PageHeader — status pill in meta, address title, date + inspector meta */}
      <PageHeader
        title={inspection.propertyAddress || m.inspections_hub_untitled()}
        meta={
          <span className="flex items-center gap-2 flex-wrap">
            <Pill tone={statusTone(inspection.status)}>
              {humanizeStatus(inspection.status)}
            </Pill>
            <span className="text-ih-fg-3">
              {formatInspectionDateTime(inspection.date, undefined, displayTz, fmt)}
            </span>
            {peopleCard.inspector?.name && (
              <span className="text-ih-fg-3">&middot; {peopleCard.inspector.name}</span>
            )}
          </span>
        }
        actions={
          <>
            {/* The theme control that used to sit here was standing in for the
                sidebar's user menu, which this page did not have. It does now. */}
            {canEditReports && (
              <Link
                to={`/inspections/${inspection.id}/edit`}
                className="inline-flex items-center justify-center font-bold rounded-md transition-all h-9 px-4 text-[13px] gap-2 bg-ih-primary text-ih-fg-inverse hover:bg-ih-primary-600"
              >
                {m.inspections_hub_action_open_editor()}
              </Link>
            )}
            {reportShipped && (
              <Link
                to={`/report-view/${tenantSlug}/${inspection.id}`}
                className="inline-flex items-center justify-center font-bold rounded-md transition-all h-9 px-4 text-[13px] gap-2 bg-ih-bg-card border border-ih-border text-ih-fg-2 hover:bg-ih-bg-muted"
              >
                {m.inspections_hub_action_view_report()}
              </Link>
            )}
          </>
        }
      />

      <PublishNotice show={publishNotice} notice={lastPublishNotice} />

      {/* Six blocks — responsive 2-col grid (1-col on mobile).
          `items-start`: grid rows stretch their items to equal height by
          default, so a three-line Schedule card was inflated to match whatever
          sat beside it and rendered as mostly blank. Cards size to their own
          content; the columns no longer have to agree. */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-start">
        {/* Cards follow the job, not the schema: everything you settle BEFORE
            the visit, then the visit, then what happens after it. The old order
            interleaved them (status before services and agreement; invoice
            before the report it bills for), so the page had no through-line to
            read down.

            1. Schedule — when and who. Editable here: both facts describe the
            order, and the card that showed them used to send you into the
            report editor to change them. ------------------------------ */}
        <ScheduleCard
          inspectionId={inspection.id}
          date={inspection.date}
          inspectorId={inspection.inspectorId}
          inspectorName={peopleCard.inspector?.name ?? peopleCard.inspector?.email ?? null}
          members={pickers.members.data}
          membersStatus={pickers.members.status}
          onRequestMembers={pickers.request}
          onRetryMembers={pickers.retry}
          displayTz={displayTz}
          canEdit={access.canChangeSchedule}
        />

        {/* 2. People — who. Editable (Plan 1B Task 5): PeopleEditor sources rows
            from inspection_people (the `people` loader array) grouped by role
            kind, replacing the old read-only client/agents/inspector text
            block. Client SMS consent (Track L (E)) stays a small addendum
            underneath, keyed off the same primary-client projection
            (getPeopleCard) the rest of the page already uses. */}
        <div className="space-y-4">
          <PeopleEditor
            people={people}
            roleProfiles={pickers.roleProfiles.data}
            roleList={{ status: pickers.roleProfiles.status, onRequest: pickers.request, onRetry: pickers.retry }}
            isAdmin={isAdmin}
            openAddSignal={addPersonSignal}
          />
          {peopleCard.client && (
            <Card className="p-4" id="client-sms-consent">
              <ClientSmsConsent
                consent={smsConsent}
                fetcher={attestSms}
                attesting={attesting}
              />
            </Card>
          )}
        </div>

        {/* 3. Services — what was sold. IA-87: the lines are editable now;
            until this card had verbs, an inspection created without services
            could never be made billable from anywhere but the report editor's
            price box. ------------------------------------------------- */}
        <ServicesCard services={services} catalog={serviceCatalog} canManage={isAdmin} />

        {/* 3a. Visits — the job as it actually happens. A radon test is a
            drop-off and a pickup two days apart; until this card existed the
            second half of the job was in the inspector's head and nowhere
            else. Sits beside Services on purpose: the visits ARE what the
            services committed the company to turning up for. -------- */}
        <VisitsCard
          visits={visits}
          visitTypes={visitTypes}
          suggestedTypeIds={suggestedTypeIds}
          role={role}
          formatDate={(iso) => formatInspectionDateTime(iso, undefined, displayTz, fmt)}
        />

        {/* 3b. Reports — what gets DELIVERED. The order-wide report pill above
            answers "is the report out"; with several deliverables on one order
            that question no longer has one answer. ------------------- */}
        <ReportsCard
          reports={hub.reports ?? []}
          canManage={isAdmin}
          translationEnabled={inspection.courtesyTranslationEnabled ?? false}
          formatDate={(iso) => formatInspectionDateTime(iso, undefined, displayTz, fmt)}
        />

        {/* 4. Signing requests — the paperwork the visit needs -------- */}
        <Card className="p-5">
          <BlockHeading title={m.inspections_hub_block_agreement()} pill={blocks.agreement} />
          <SigningRequests
            requests={hub.agreementRequests}
            canManageSigners={isAdmin}
            displayTz={displayTz}
            onSend={() => agreementModal.setOpen(true)}
            canSend={access.canAct}
            onPreSign={setPreSigningId}
          />
          {/* The gate that decides whether a signature is required at all. It
              was a checkbox in the report editor's settings sheet; it belongs
              with the agreements it gates. */}
          <GateToggle
            field="agreementRequired"
            checked={inspection.agreementRequired}
            label={m.inspections_hub_gate_agreement()}
            testId="hub-gate-agreement"
            canEdit={canEditOrder && (access.canTurnGateOff || !inspection.agreementRequired)}
          />
        </Card>

        {/* 5. Inspection status — the visit itself. Independent of report
            publishing. */}
        <LifecycleCard status={inspection.status} inspectionId={inspection.id} canComplete={access.canEditInspection} canCancel={access.canCancel} canRestore={access.canRestore} />

        {/* 5b. Communication — what has been said, and what we sent. The
            client already had a Messages tab; this is the inspector's first
            surface for the same conversation (IA-105), plus the Outbox that
            answers "did the agent get the report" without opening email.
            Gated on the SERVER's viewCommunication bit (§7.5 item 1): the
            payload endpoint 403s a withdrawn viewer, so rendering the card
            would only produce a section whose every expand errors. */}
        {canViewCommunication && (
          <CommunicationSection
            inspectionId={inspection.id}
            counts={hub.communication ?? { delivered: 0, needsAttention: 0, unread: 0, rulesActive: 0 }}
            reportPublished={reportShipped}
            threadOptions={people.map((p) => ({ contactId: p.contactId, name: p.name, roleLabel: p.roleLabel ?? null }))}
            onGetConsent={() => document.getElementById("client-sms-consent")?.scrollIntoView({ behavior: "smooth", block: "center" })}
          />
        )}

        {/* 6. Report — the deliverable ------------------------------- */}
        <Card className="p-5">
          <BlockHeading title={m.inspections_hub_block_report()} pill={blocks.report} />
          {reportShipped ? (
            // Already shipped — read-only for publishing. The header "View report"
            // link covers viewing. #119: a published baseline can spawn a
            // re-inspection that carries forward its still-open flagged items.
            <>
              {/* Publication, which report_versions records — not delivery, which
                  nothing here does. "Delivered to the client" was false for any
                  inspector who left the notify boxes unticked, and the Send
                  report button below is the tell. */}
              {primaryEditingAgain && (
                <p className="mb-2" data-testid="hub-published-editing">
                  <Pill tone="warning">{m.inspections_published_state_label({ version: primaryReport?.latestVersionNumber ?? 0 })}</Pill>
                </p>
              )}
              <p className="text-[12px] text-ih-fg-3 mb-3">
                {publishedAt
                  ? m.inspections_hub_report_published_on({
                      date: formatInspectionDateTime(new Date(publishedAt * 1000).toISOString(), undefined, displayTz, fmt),
                    })
                  : m.inspections_hub_report_published()}
              </p>
              <div className="flex items-center gap-2 flex-wrap">
                {canEditOrder && (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => reinspectModal.setOpen(true)}
                  >
                    {m.inspections_hub_report_create_reinspection()}
                  </Button>
                )}
                {canSendReport && (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => setSendReportOpen(true)}
                  >
                    {m.inspections_hub_report_send()}
                  </Button>
                )}
                {canSendReport && (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => setSendSmsOpen(true)}
                  >
                    {m.inspections_hub_report_send_sms()}
                  </Button>
                )}
                {/* #69 — HERE, on the singular REPORT card, not on the plural
                    REPORTS card. An order can have a published report and an
                    EMPTY deliverables list, and the log then sat under the
                    words "No reports on this order yet". This block is already
                    inside `reportShipped`, which is the log's own precondition. */}
                <Link
                  to={`/inspections/${inspection.id}/repair-requests`}
                  data-testid="hub-repair-log-link"
                  className={buttonClasses({ variant: "secondary", size: "sm" })}
                >
                  {m.inspections_hub_report_repair_log()}
                </Link>
                {/* #484 — a published report being edited again offers the same
                    Publish the not-yet-shipped states do: same button, same
                    modal, same notify-client choice as the editor. */}
                {reportActionList.includes('publish') && (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={handlePublishClick}
                  >
                    {m.inspections_hub_report_publish()}
                  </Button>
                )}
                {reportActionList.includes('unpublish') && <RetractReportControl />}
              </div>
            </>
          ) : (
            // Not shipped yet: the status line always applies, the action row
            // only for roles that have an action to take.
            <>
              {inspection.reportStatus === REPORT_STATUS.SUBMITTED && (
                <p className="text-[12px] text-ih-fg-3 mb-3">
                  {m.inspections_hub_report_submitted()}
                </p>
              )}
              {inspection.reportStatus === REPORT_STATUS.IN_PROGRESS && hub.publishReadiness.ready && (
                <p className="text-[12px] text-ih-fg-3 mb-3">
                  {m.inspections_hub_report_ready()}
                </p>
              )}
              {reportBlockersPending && (
                <p className="text-[12px] text-ih-fg-3 mb-3">
                  {m.inspections_hub_report_blockers({ count: hub.publishReadiness.blockingCount })}
                </p>
              )}
              {(reportActionList.length > 0 || (reportBlockersPending && canEditReports)) && (
              <div className="flex items-center gap-2 flex-wrap">
                {reportActionList.includes('publish') && (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={handlePublishClick}
                  >
                    {m.inspections_hub_report_publish()}
                  </Button>
                )}
                {reportActionList.includes('submit') && (
                  <submitReport.Form method="post" onSubmit={latchSubmit()}>
                    <input type="hidden" name="intent" value="submit" />
                    <button
                      type="submit"
                      {...pendingProps(submittingReport)}
                      className={`px-3 py-1.5 rounded-md bg-ih-primary text-ih-fg-inverse text-[12px] font-bold hover:bg-ih-primary-600 disabled:opacity-60 ${PENDING_CLASS}`}
                    >
                      {submittingReport ? m.inspections_hub_report_submitting() : m.inspections_hub_report_submit()}
                    </button>
                  </submitReport.Form>
                )}
                {reportActionList.includes('return') && (
                  <returnReport.Form method="post" onSubmit={latchReturn()}>
                    <input type="hidden" name="intent" value="return" />
                    <button
                      type="submit"
                      {...pendingProps(returningReport)}
                      className={`px-3 py-1.5 rounded-md border border-ih-border text-[12px] font-bold text-ih-fg-2 hover:bg-ih-bg-muted disabled:opacity-60 ${PENDING_CLASS}`}
                    >
                      {returningReport ? m.inspections_hub_report_returning() : m.inspections_hub_report_return()}
                    </button>
                  </returnReport.Form>
                )}
                {reportBlockersPending && canEditReports && (
                  <Link
                    to={`/inspections/${inspection.id}/edit`}
                    className="text-[12px] font-bold text-ih-primary-text hover:underline"
                  >
                    {m.inspections_hub_report_resolve()}
                  </Link>
                )}
              </div>
              )}
            </>
          )}

          {/* IA-40 — Published versions. The signed, immutable version history had
              no entry point anywhere in the app; this is it. Each amendment
              links to a field-level diff against its immediate predecessor. */}
          {versions.length > 0 && (
            <div className="mt-4 pt-4 border-t border-ih-border">
              <p className="text-[11px] font-bold uppercase tracking-wider text-ih-fg-3 mb-2">
                {m.inspections_hub_versions_title()}
              </p>
              <ul className="space-y-2">
                {versions.map((v) => {
                  const href = versionDiffHref(inspection.id, v.versionNumber);
                  return (
                    <li key={v.versionNumber} className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-[13px] font-semibold text-ih-fg-1">
                            {m.inspections_hub_versions_version({ n: v.versionNumber })}
                          </span>
                          {v.versionNumber > 1 && (
                            <Pill tone="gen">{m.inspections_hub_versions_amendment()}</Pill>
                          )}
                          {v.publishedAt && (
                            <span className="text-[11px] text-ih-fg-3">
                              {formatInspectionDateTime(new Date(v.publishedAt * 1000).toISOString(), undefined, displayTz, fmt)}
                            </span>
                          )}
                        </div>
                        {v.summary && (
                          <p className="text-[12px] text-ih-fg-3 mt-0.5 line-clamp-2">{v.summary}</p>
                        )}
                      </div>
                      {href && (
                        <Link
                          to={href}
                          className="shrink-0 text-[12px] font-bold text-ih-primary-text hover:underline"
                        >
                          {m.inspections_hub_versions_view_changes()}
                        </Link>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          )}

          {/* #528 — Inspection history: the events around the order
              (publish, amend, retract, send, order changes, completion),
              distinct from "Published versions" above (per-publish snapshots
              with diffs). Collapsed disclosure; retention is indefinite —
              the audit chain is a signed evidence chain that is never swept.
              The writes fire for hub paths too: the hub calls the same
              publish/send endpoints as the editor. */}
          <div className="mt-4 pt-4 border-t border-ih-border">
            <p className="text-[11px] font-bold uppercase tracking-wider text-ih-fg-3 mb-1">
              {m.inspections_hub_history_title()}
            </p>
            <EntityAuditTrail entityId={inspection.id} timeZone={displayTz} />
          </div>

          {/* The order-wide gate's release. It belongs on the REPORT card by the
              same rule GateToggle follows — the card for the artifact it gates —
              and the artifact here is the reports, plural. Admin-only: this
              hands a client something the tenant's own rules said to hold. */}
          {isAdmin && (
            <ReportGateUnlock
              unlockedAt={inspection.unlockedAt ?? null}
              unlockedByName={inspection.unlockedByName ?? null}
              unlockReason={inspection.unlockReason ?? null}
              formatDate={(iso) => formatInspectionDateTime(iso, undefined, displayTz, fmt)}
            />
          )}
        </Card>
        {/* #529 — the report settings (template, required defect fields, appearance profile, cover photo)
            moved here from the report editor's settings sheet; the editor no longer has a settings entry. */}
        <InspectionSettingsCard inspectionId={inspection.id} initialSettings={settings} canEdit={canEditReports} />
        {/* 7. Invoice — getting paid for it. IA-87 ②: the amount was display
            only; the base price is editable here when nothing outranks it. */}
        <InvoiceCard
          pill={blocks.invoice}
          amountCents={invoiceAmountCents}
          currency={hub.invoice?.currency}
          paid={invoicePaid}
          sent={invoiceSent}
          payUrl={hub.invoice?.payUrl}
          payUrlUnavailable={hub.invoice?.payUrlUnavailable}
          hasServiceLines={services.length > 0}
          paymentRequired={inspection.paymentRequired}
          basePriceCents={inspection.price}
          canManagePrice={isAdmin && canSeeMoney}
          canEditGate={canEditOrder && (access.canTurnGateOff || !inspection.paymentRequired)}
          canRequestPayment={access.canAct}
          heldDeposit={hub.heldDeposit}
          requestableCents={requestableCents}
          formatDate={(iso) => formatInspectionDateTime(iso, undefined, displayTz, fmt)}
          onRequestPayment={() => paymentModal.setOpen(true)}
        />

        {/* 8. Order details — the back-office facts. Last on purpose: nobody
            opens the hub to read a referral source. --------------------- */}
        <OrderDetailsCard
          closingDate={inspection.closingDate}
          referenceNumber={inspection.referenceNumber}
          referralSource={inspection.referralSource}
          referralSources={pickers.referralSources.data}
          onRequestSources={pickers.request}
          referredByContactId={inspection.referredByContactId ?? null}
          referredByName={inspection.referredByName ?? null}
          canEdit={canEditOrder}
        />

      </div>

      {/* The statutory form, if this inspection produces one and the deployment
          publishes that revision. Absent is the ordinary case: a deployment
          shipping no forms answers `available:false` for every inspection, so
          the control does not render rather than rendering and then failing.
          It brings its own Card, and is deliberately NOT folded into
          DocumentsSection below — see the component for why. */}
      {statutoryForm.available && statutoryForm.notice ? (
        <StatutoryDeliverable
          formTitle={statutoryForm.formTitle ?? ""}
          revision={statutoryForm.revision ?? ""}
          effectiveDate={statutoryForm.effectiveDate ?? ""}
          notice={statutoryForm.notice}
          href={`/api/inspections/${inspection.id}/statutory-form.pdf`}
        />
      ) : null}

      {/* Documents — shared section (unified portal ⑦). Renders regardless of
          report status (uploads are pre/intra-inspection). Inspector can upload
          with a visibility toggle and delete any document. */}
      <DocumentsSection
        items={documents}
        canUpload
        showVisibilityToggle
        allowDeleteAny
        downloadHref={(docId) => `/api/inspections/${inspection.id}/documents/${docId}`}
        onUpload={(file, opts) => docUploadLatch(() => { void onDocUpload(file, opts); })}
        onDelete={onDocDelete}
        uploading={docUploading}
        error={docError}
      />

      {/* The last thing on the page, apart from everything above: erasing the
          inspection is not a step in its life. Cancelling is the one with a way back. */}
      <DeleteInspectionBlock
        inspectionId={inspection.id}
        canCancelInstead={access.canCancel}
        facts={deleteFacts(hub, hub.lifecycle.moneyCollected)}
        mayDelete={hub.lifecycle.mayDelete}
      />

      {/* Send-agreement modal — the shared multi-signer modal (IA-65). Seeded
          with the inspection's primary client so the single-signer case stays
          one click, but a co-client or agent can be added without leaving. */}
      <SendAgreementModal
        open={agreementModal.open}
        templates={hub.agreements}
        initialSigners={
          peopleCard.client?.email
            ? [{ name: peopleCard.client.name || peopleCard.client.email, email: peopleCard.client.email, role: "client" }]
            : undefined
        }
        busy={agreementModal.busy}
        onSend={submitSendAgreement}
        onClose={() => agreementModal.setOpen(false)}
      />
      {agreementModal.error && (
        <p className="text-[12px] font-medium text-ih-bad-fg">{agreementModal.error}</p>
      )}

      {/* Inspector pre-sign — the envelope-level signature an inspector applies
          before the client sees it. Moved off the Library page with the rest of
          signer management (IA-65). */}
      <Modal
        open={!!preSigningId}
        onClose={() => setPreSigningId(null)}
        title={m.library_agreements_sign_title()}
      >
        <p className="text-sm text-ih-fg-3 mb-4">{m.library_agreements_sign_desc()}</p>
        <SignaturePad
          onSubmit={submitPreSignature}
          onCancel={() => setPreSigningId(null)}
          label={m.library_agreements_save_signature()}
        />
        {preSignModal.error && <p className="text-sm text-ih-bad-fg mt-3">{preSignModal.error}</p>}
      </Modal>

      {/* Request-payment modal — shared Modal primitive (no window.confirm) */}
      <RequestPaymentModal
        open={paymentModal.open}
        recipientEmail={peopleCard.client?.email ?? ""}
        amountLabel={formatCents(requestableCents ?? invoiceAmountCents, { currency: hub.invoice?.currency })}
        resend={invoiceSent}
        fetcher={paymentModal.fetcher}
        submitting={paymentModal.busy}
        error={paymentModal.error}
        onClose={() => paymentModal.setOpen(false)}
      />

      {/* Publish modal — shared Modal primitive (no window.confirm) */}
      <PublishReportModal
        open={publishModal.open}
        isAmendment={nextPublishIsAmendment}
        noticeChoice={primaryEditingAgain}
        courtesyTranslationEnabled={inspection.courtesyTranslationEnabled ?? false}
        courtesyTranslationLocale={COURTESY_TRANSLATION_LOCALE}
        clientPrefersTranslation={inspection.clientLocale === COURTESY_TRANSLATION_LOCALE}
        autoSign={inspection.autoSignOnPublish ?? false}
        orderCompleted={inspection.status === INSPECTION_STATUS.COMPLETED}
        blockingCount={hub.publishReadiness.blockingCount}
        paymentRequired={inspection.paymentRequired}
        agreementRequired={inspection.agreementRequired}
        fetcher={publishModal.fetcher}
        submitting={publishModal.busy}
        error={publishModal.error}
        onClose={() => publishModal.setOpen(false)}
        onPublishSubmit={setLastPublishNotice}
      />

      {/* Publish pre-flight gate — the defect list the hub used to show only
          as a count, in the editor's own PublishGateModal. onJump navigates
          into the editor, where defects get fixed: the editor has no
          per-defect deep link yet, so this lands on the editor for the
          inspection and the list names section › item › defect. onProceed is
          the IA-7 warning path ("Publish anyway") — it opens the publish
          dialog with the soft gaps acknowledged. */}
      <PublishGateModal
        open={gateOpen}
        readiness={gateReadiness}
        onClose={() => setGateOpen(false)}
        onProceed={() => {
          setGateOpen(false);
          publishModal.setOpen(true);
        }}
        onJump={() => {
          setGateOpen(false);
          navigate(`/inspections/${inspection.id}/edit`);
        }}
      />

      {/* Send-report modal — shared Modal primitive (no window.confirm). Only
          mounted while open (SendReportModal always renders its Modal as
          open — see its own doc comment). */}
      {sendReportOpen && (
        <SendReportModal
          people={people}
          fetcher={sendReportFetcher}
          onClose={() => setSendReportOpen(false)}
          onAddPerson={() => {
            setSendReportOpen(false);
            setAddPersonSignal((n) => n + 1);
          }}
        />
      )}

      {sendSmsOpen && (
        <SendSmsModal
          people={people}
          fetcher={sendSmsFetcher}
          onClose={() => setSendSmsOpen(false)}
        />
      )}

      {/* Create-re-inspection modal — shared Modal primitive (no window.confirm) */}
      <CreateReinspectionModal
        open={reinspectModal.open}
        candidates={reinspectCandidates}
        fetcher={reinspectModal.fetcher}
        submitting={reinspectModal.busy}
        error={reinspectModal.error}
        onClose={() => reinspectModal.setOpen(false)}
      />
    </div>
  );
}

/** Shared block heading: a label plus an optional derived status pill. */
/* ------------------------------------------------------------------ */
/*  Error boundary                                                     */
/* ------------------------------------------------------------------ */

/**
 * Surfaces a missing/forbidden inspection (404/403) or an unexpected render
 * error as an actionable message with a route back, instead of a blank page.
 */
export function ErrorBoundary() {
  return (
    <RouteErrorNotice
      error={useRouteError()}
      messages={{ notFound: m.inspections_hub_eb_not_found(), forbidden: m.inspections_hub_eb_forbidden(), generic: m.inspections_hub_eb_generic() }}
      back={{ to: "/inspections", label: m.inspections_hub_eb_back() }}
    />
  );
}
