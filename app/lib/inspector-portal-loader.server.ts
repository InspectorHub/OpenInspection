/**
 * The inspector-portal loader, extracted from app/routes/inspector-portal.tsx
 * so the route file stays under the file-size cap. `HubData` / `PeopleAgent`
 * live here too: nothing outside the loader reads them. Behavior unchanged.
 */
import { requireToken } from "~/lib/session.server";
import { createApi } from "~/lib/api-client.server";
import { type HubPayload } from "~/lib/hub-blocks";
import { isReportPublished } from "~/lib/status";
import { type DocumentItem } from "~/components/DocumentsSection";
import { type PersonRow } from "~/components/inspection/PeopleEditor";
import { loadInspectionSettings } from "~/lib/inspection-settings-loader.server";
import { type CatalogService } from "~/components/inspector-portal/ServicesCard";
import { type ReportRow } from "~/components/inspector-portal/ReportsCard";
import { loadVisits } from "~/lib/inspection-visits";
import { type ReinspectCandidate, type ReportVersionRow } from "~/lib/inspector-portal-helpers";
import type { RestorableStatus } from "../../server/lib/inspection/cancel-restore";
import { meAccessFromBody } from "~/lib/hub-access";
import { getCloudflareEnv, type LoadContext } from "~/lib/load-context";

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

/*  Loader                                                             */
/* ------------------------------------------------------------------ */

export async function loadHubData({ request, params, context }: { request: Request; params: { id: string }; context: LoadContext }) {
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

/** The loader's return shape, for the page hook. */
export type HubLoaderData = Awaited<ReturnType<typeof loadHubData>>;
