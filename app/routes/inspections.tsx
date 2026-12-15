import { useState, useEffect, useMemo } from "react";
import { useLoaderData, useFetcher, useNavigate } from "react-router";
import type { ShouldRevalidateFunctionArgs } from "react-router";
import type { Inspection } from "~/lib/dashboard-schema";
import { tabMatches, matchesWorkflow } from "~/lib/dashboard-filters";
import { useGuardedSubmit } from "~/hooks/useGuardedSubmit";
import { useSessionContext, useDisplayTimeZone, useCapability } from "~/hooks/useSessionContext";
import { computeOnboardingSteps } from "~/lib/onboarding-progress";
import { SeatBanner } from "~/components/SeatBanner";
import { QuotaBanner } from "~/components/QuotaBanner";
import { isStaffRole } from "~/lib/access";
import { m } from "~/paraglide/messages";
import { LoadFailedNotice } from "~/components/LoadFailedNotice";
import { FiltersDrawer } from "~/components/dashboard/FiltersDrawer";
import { ColumnsPopover } from "~/components/dashboard/ColumnsPopover";
import { InspectionsPageHeader } from "~/components/dashboard/InspectionsPageHeader";
import { DashboardInspectionRow } from "~/components/dashboard/DashboardInspectionRow";
import { InspectionsListSection } from "~/components/dashboard/InspectionsListSection";
import { useInspectionsList } from "~/hooks/useInspectionsList";
import type { loader } from "./inspections-loader.server";

// Re-exported for unit tests (tests/web import these from ~/routes/inspections).
export { tabMatches, matchesWorkflow };

// Loader / action live in their own server modules (same pattern as
// inspection-edit/loader.server.ts + action.server.ts). `meta` stays here:
// it is a client export, so re-exporting it from a .server module would pull
// server code into the client bundle.
export { loader } from "./inspections-loader.server";
export { action } from "./inspections-action.server";

// `shouldRevalidate` stays here: it is a client export, so re-exporting it
// from a .server module would pull server code into the client bundle
// (same reason `meta` above is defined here, not in the loader module).
// A chunk with more behind it (`more=1`) does not re-read the list; the last one does.
export function shouldRevalidate({ formData, defaultShouldRevalidate }: ShouldRevalidateFunctionArgs) {
  const midBatch = formData?.get("intent") === "delete-many" && formData.get("more") === "1";
  return midBatch ? false : defaultShouldRevalidate;
}

export function meta() {
  return [{ title: m.inspections_list_meta_title() }];
}

function getGreeting() {
  if (typeof window === "undefined") return m.inspections_list_greeting_morning();
  const h = new Date().getHours();
  if (h < 12) return m.inspections_list_greeting_morning();
  if (h < 17) return m.inspections_list_greeting_afternoon();
  return m.inspections_list_greeting_evening();
}

/* ------------------------------------------------------------------ */
/*  Action                                                             */
/* ------------------------------------------------------------------ */


export default function InspectionsPage() {
  const { buckets: loadedBuckets, conciergePending, greeting: _ssrGreeting, tags, checklistDismissed: loaderDismissed, templateCount, serviceCount, scheduleSet, quotaCaps, quotaUsage, quotaResetsAt, loadFailed } = useLoaderData<typeof loader>();
  const sessionCtx = useSessionContext();
  // Scheduled times render in the viewer's effective zone, resolved once here
  // rather than per row (and never left to the browser — see format-date).
  const displayTz = useDisplayTimeZone();
  const [greeting, setGreeting] = useState(_ssrGreeting);
  useEffect(() => { setGreeting(getGreeting()); }, []);
  const navigate = useNavigate();
  const fetcher = useFetcher();

  const list = useInspectionsList({ loadedBuckets });

  /* ---- IA-12 Onboarding checklist ---- */
  // Optimistic dismiss: hide immediately on click, persist via BFF.
  const [checklistDismissedOptimistic, setChecklistDismissedOptimistic] = useState(false);
  // #106 - dismissing the checklist is a per-user write. The generic
  // `fetcher` above stays raw: it carries the batch delete (one request for the
  // whole selection) and the status change, both exempt for the reasons at their sites.
  // The card hides itself optimistically on the same click, so there is no
  // control left on screen to leave pending.
  // submit-guard-allow-no-busy: the control this fires is unmounted by the click.
  const { submit: submitDismiss } = useGuardedSubmit();
  const checklistDismissed = loaderDismissed || checklistDismissedOptimistic;

  /* ---- IA-12: Onboarding steps ---- */
  // Session branding falls back to OpenInspection until the company sets a name.
  const onboardingSteps = useMemo(() => {
    const companyName = sessionCtx?.branding?.companyName ?? 'OpenInspection';
    const companyNameSet = companyName !== 'OpenInspection';
    // A non-UTC tenant timezone means the workspace has configured it (option A).
    const timezoneSet = (sessionCtx?.branding?.defaultTimezone ?? 'UTC') !== 'UTC';
    const inspectionCount = list.allInspections.length;
    return computeOnboardingSteps({
      companyNameSet,
      timezoneSet,
      templateCount,
      serviceCount,
      inspectionCount,
      scheduleSet,
    });
  }, [sessionCtx, templateCount, serviceCount, scheduleSet, list.allInspections]);

  /* ---- Batch actions ---- */
  // F55 — a deleted inspection's field data used to survive on the device
  // indefinitely; the hook clears it once the server confirms the delete.
  const canDelete = useCapability("deleteInspection");
  const canScheduleOthers = useCapability("scheduleOthers");
  // Staff book jobs and set the booking's status; they have no setup checklist, no completed visits, and no editor.
  const isStaff = sessionCtx !== null && isStaffRole(sessionCtx.user.role);
  const canOpenEditor = useCapability("editReports");

  const batchDelete = () => { list.deleteMany([...list.selectedIds]); };

  /* ---- Status transition ---- */
  const transitionStatus = (id: string, status: string) => {
    // busy-controls-allow: PATCH /api/inspections/:id sets the status absolutely (a repeat rewrites the same value) and only audits a change from the stored status, so it sends no email or SMS and adds no second audit row
    fetcher.submit({ intent: "status", id, status }, { method: "post" });
  };


  const tenantSlug = sessionCtx?.branding?.tenantSlug ?? null;

  const billingUrl = sessionCtx?.branding?.portalBaseUrl ? `${sessionCtx.branding.portalBaseUrl}/billing` : undefined;


  const renderRow = (insp: Inspection) => (
    <DashboardInspectionRow
      key={insp.id}
      insp={insp}
      reportView={list.activeTab === "published" || list.activeTab === "to_review"}
      tenantSlug={tenantSlug}
      selectedIds={list.selectedIds}
      isColumnVisible={list.isColumnRendered}
      toggleSelect={list.deleting ? () => {} : list.toggleSelect}
      transitionStatus={transitionStatus}
      timeZone={displayTz}
      orderStatusesOnly={isStaff} canChangeStatus={!isStaff || canScheduleOthers} canRestore={canScheduleOthers}
      canOpenEditor={canOpenEditor}
    />
  );


  return (
    <div className="space-y-ih-list">
      {/* IA-118 — an empty dashboard is this page's strongest claim: it says the
          operator has no work. Do not make it because a request failed. */}
      {loadFailed && <LoadFailedNotice />}
      {/* F3 — Seat quota banner */}
      {sessionCtx?.seatUsage && (
        <SeatBanner usage={sessionCtx.seatUsage} billingUrl={billingUrl} />
      )}

      {/* Free-tier quota notes — one per capped metric; each hides below 80%. */}
      {quotaCaps && quotaUsage && (
        <>
          {(["inspections", "email"] as const).map((metric) => (
            <QuotaBanner
              key={metric}
              metric={metric}
              used={quotaUsage[metric]}
              cap={quotaCaps[metric]}
              resetsAt={quotaResetsAt}
            />
          ))}
        </>
      )}

      <InspectionsPageHeader
        list={list}
        greeting={greeting}
        conciergePending={conciergePending}
        tags={tags}
        isStaff={isStaff}
        onboardingSteps={onboardingSteps}
        checklistDismissed={checklistDismissed}
        onDismissChecklist={() => {
          setChecklistDismissedOptimistic(true);
          submitDismiss(
            { intent: "dismiss-checklist" },
            { method: "post" },
          );
        }}
        onNewInspection={() => navigate("/inspections/new")}
        canDelete={canDelete}
        onOpenTrash={() => navigate("/inspections/trash")}
      />

      <InspectionsListSection
        list={list}
        deleteFailures={list.deleteFailures}
        addressOf={list.addressOf}
        dismissFailures={list.dismissFailures}
        canDelete={canDelete}
        deleting={list.deleting}
        batchDelete={batchDelete}
        renderRow={renderRow}
        onCreate={() => navigate("/inspections/new")}
        restricted={sessionCtx?.user.capabilities?.viewAllInspections === false}
      />

      {/* Command Palette is mounted once at auth-layout (IA-49) so Cmd/Ctrl+K
          works workspace-wide, not only on this page. */}

      {/* Filters drawer */}
      <FiltersDrawer
        open={list.filtersOpen}
        onClose={() => list.setFiltersOpen(false)}
        filterDateFrom={list.filterDateFrom}
        filterDateTo={list.filterDateTo}
        filterAgentId={list.filterAgentId}
        setFilterDateFrom={list.setFilterDateFrom}
        setFilterDateTo={list.setFilterDateTo}
        setFilterAgentId={list.setFilterAgentId}
      />

      {/* Columns popover — anchored to the toolbar "Columns" button */}
      <ColumnsPopover open={list.columnsOpen} onClose={() => list.setColumnsOpen(false)} anchorRef={list.columnsBtnRef}
        isColumnVisible={list.isColumnVisible} toggleColumn={list.toggleColumn} resetColumns={list.resetColumns} />
    </div>
  );
}
