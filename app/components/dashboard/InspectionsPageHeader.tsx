/**
 * Page header block for the inspections dashboard, split from
 * app/routes/inspections.tsx to keep that file under the file-size cap.
 *
 * PageHeader + stat cards + onboarding checklist + the list controls
 * (focus bar, workflow tabs, filter strip, toolbar). The list itself
 * lives in InspectionsListSection.
 */
import type { ComponentProps } from "react";
import { PageHeader, TabStrip, Button, Icon } from "@core/shared-ui";
import { TABS, type Tag } from "~/lib/dashboard-schema";
import { OnboardingChecklist } from "~/components/dashboard/OnboardingChecklist";
import { InspectionsToolbar } from "~/components/dashboard/InspectionsToolbar";
import { InspectionsFilterStrip } from "~/components/dashboard/InspectionsFilterStrip";
import { InspectionsStatCards, STAT_TARGETS } from "~/components/dashboard/InspectionsStatCards";
import { InspectionsFocusBar } from "~/components/dashboard/InspectionsFocusBar";
import { m } from "~/paraglide/messages";
import type { InspectionsListState } from "~/hooks/useInspectionsList";

type InspectionsPageHeaderProps = {
  list: InspectionsListState;
  greeting: string;
  conciergePending: number;
  tags: Tag[];
  isStaff: boolean;
  onboardingSteps: ComponentProps<typeof OnboardingChecklist>["steps"];
  checklistDismissed: boolean;
  onDismissChecklist: () => void;
  onNewInspection: () => void;
  /** The recycle bin is offered to whoever may delete; the API enforces the same rule. */
  canDelete: boolean;
  onOpenTrash: () => void;
};

export function InspectionsPageHeader({
  list,
  greeting,
  conciergePending,
  tags,
  isStaff,
  onboardingSteps,
  checklistDismissed,
  onDismissChecklist,
  onNewInspection,
  canDelete,
  onOpenTrash,
}: InspectionsPageHeaderProps) {
  return (
    <>
      {/* PageHeader */}
      <PageHeader
        title={greeting}
        meta={
          <>
            {list.counts.upcoming === 1
              ? m.inspections_list_meta_upcoming_one({ count: list.counts.upcoming })
              : m.inspections_list_meta_upcoming_other({ count: list.counts.upcoming })}
            {list.counts.needsAttention > 0 && (
              <span>
                {" "}&middot;{" "}
                {list.counts.needsAttention === 1
                  ? m.inspections_list_meta_needs_one({ count: list.counts.needsAttention })
                  : m.inspections_list_meta_needs_other({ count: list.counts.needsAttention })}
              </span>
            )}
            {conciergePending > 0 && (
              <span>
                {" "}&middot;{" "}
                {conciergePending === 1
                  ? m.inspections_list_meta_pending_one({ count: conciergePending })
                  : m.inspections_list_meta_pending_other({ count: conciergePending })}
              </span>
            )}
          </>
        }
        actions={
          <>
            {/* Page-level actions only. List controls (search / filters /
                columns) live in the table toolbar strip below — DS two-layer
                actions convention. */}
            {canDelete && (
              <Button variant="ghost" size="sm" onClick={onOpenTrash}>
                {m.inspections_list_trash_link()}
              </Button>
            )}
            {!list.listTooShortToNarrow && (
              <Button variant="secondary" size="sm" onClick={list.exportCsv}>
                {m.inspections_list_action_export()}
              </Button>
            )}
            <Button variant="primary" size="sm" icon={<Icon name="plus" size={14} />} onClick={onNewInspection}>{m.inspections_list_action_new()}</Button>
          </>
        }
      />

      {/* Stat cards — quick-jump to buckets. Four zeroes are not a summary. */}
      {!list.listTooShortToNarrow && <InspectionsStatCards counts={list.counts} targets={STAT_TARGETS} />}

      {/* IA-12 — Onboarding checklist (hidden when dismissed or allDone) */}
      {/* Setup steps belong to whoever creates inspections; an office user has none to take. */}
      {!isStaff && <OnboardingChecklist
        steps={onboardingSteps}
        dismissed={checklistDismissed}
        onDismiss={onDismissChecklist}
        onOpenWizard={onNewInspection}
      />}

      {/* Everything that narrows a list, hidden while there is no list. */}
      {!list.listTooShortToNarrow && (<>
      <InspectionsFocusBar focus={list.activeFocus} />

      {/* Workflow tabs */}
      <TabStrip
        tabs={TABS.map((t) => ({ id: t.key, label: t.label, count: t.key === "all" ? undefined : (list.tabCounts[t.key] ?? 0) }))}
        activeId={list.activeTab}
        onChange={list.setWorkflowTab}
      />

      <InspectionsFilterStrip
        activeFilter={list.activeFilter}
        setActiveFilter={list.setActiveFilter}
        filterCounts={list.filterCounts}
        tags={tags}
        activeTagFilter={list.activeTagFilter}
        setActiveTagFilter={list.setActiveTagFilter}
      />

      {/* Table toolbar strip — list controls (search + filters + columns).
          Split out of the page header per the DS two-layer actions convention.
          columnsBtnRef is forwarded through so the ColumnsPopover stays anchored
          to the relocated Columns button. */}
      <InspectionsToolbar
        searchQuery={list.searchQuery}
        setSearchQuery={list.setSearchQuery}
        onOpenFilters={() => list.setFiltersOpen(true)}
        onToggleColumns={() => list.setColumnsOpen((v) => !v)}
        columnsBtnRef={list.columnsBtnRef}
      />
      </>)}
    </>
  );
}
