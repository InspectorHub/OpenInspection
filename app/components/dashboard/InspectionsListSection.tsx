/**
 * List block for the inspections dashboard, split from
 * app/routes/inspections.tsx to keep that file under the file-size cap.
 *
 * Batch-delete failures + batch actions bar + the inspection list in its
 * three shapes (empty state, grouped buckets, flat filtered view).
 * A row's props are identical in both the grouped and flat views; the
 * `renderRow` prop keeps the two render sites in sync.
 */
import { Card, Pill, Icon, Button } from "@core/shared-ui";
import { BUCKET_META, type Inspection } from "~/lib/dashboard-schema";
import { BatchDeleteFailures } from "~/components/dashboard/BatchDeleteFailures";
import { InspectionsEmptyState } from "~/components/dashboard/InspectionsEmptyState";
import { m } from "~/paraglide/messages";
import type { InspectionsListState } from "~/hooks/useInspectionsList";

type InspectionsListSectionProps = {
  list: InspectionsListState;
  deleteFailures: React.ComponentProps<typeof BatchDeleteFailures>["failures"];
  addressOf: Map<string, string | null>;
  dismissFailures: () => void;
  canDelete: boolean;
  deleting: boolean;
  batchDelete: () => void;
  renderRow: (insp: Inspection) => React.ReactNode;
  onCreate: () => void;
  restricted: boolean;
};

export function InspectionsListSection({
  list,
  deleteFailures,
  addressOf,
  dismissFailures,
  canDelete,
  deleting,
  batchDelete,
  renderRow,
  onCreate,
  restricted,
}: InspectionsListSectionProps) {
  return (
    <>
      <BatchDeleteFailures failures={deleteFailures} addressOf={addressOf} onDismiss={dismissFailures} />

      {/* Batch actions bar */}
      {list.selectedIds.size > 0 && (
        <div className="flex items-center gap-3 px-4 py-2.5 bg-ih-primary-tint rounded-lg border border-ih-border">
          <span className="text-[13px] font-bold text-ih-primary-text">
            {m.inspections_list_batch_selected({ count: list.selectedIds.size })}
          </span>
          {canDelete && <Button variant="danger" size="sm" pending={deleting} onClick={batchDelete}>{m.common_delete()}</Button>}
          <Button variant="ghost" size="sm" className="ml-auto" onClick={() => { if (!deleting) list.selectAll(); }}>{m.inspections_list_batch_select_all()}</Button>
          <Button variant="ghost" size="sm" onClick={() => { if (!deleting) list.clearSelection(); }}>{m.common_clear()}</Button>
        </div>
      )}

      {/* Inspection list. An empty list has two causes and they need opposite
          remedies: a workspace with nothing in it wants a way to create the
          first inspection, and a list emptied by filters wants those filters
          gone. It used to say the first thing in both cases — telling a
          workspace with two hundred inspections that it had none — and to point
          at a button ("+ New Inspection") that does not exist under that name,
          instead of containing one. */}
      {list.totalFiltered === 0 ? (
        <Card>
          <InspectionsEmptyState
            totalAll={list.allInspections.length}
            filters={list.listFilterState}
            onClearFilters={list.clearAllFilters}
            onCreate={onCreate}
            restricted={restricted}
          />
        </Card>
      ) : list.filteredBuckets ? (
        /* Grouped bucket view */
        <div className="space-y-3">
          {Object.entries(list.filteredBuckets).map(([key, items]) => {
            if (items.length === 0) return null;
            const meta = BUCKET_META[key] ?? { label: key, hint: "" };
            const collapsed = list.collapsedBuckets.has(key);
            return (
              <Card key={key} className="overflow-hidden">
                <button
                  onClick={() => list.toggleBucket(key)}
                  className="w-full flex items-center justify-between px-4 py-3 hover:bg-ih-bg-muted transition-colors"
                >
                  <div className="flex items-center gap-3">
                    <span className="text-[10px] font-extrabold uppercase tracking-[0.15em] text-ih-fg-3">
                      {meta.label}
                    </span>
                    <span className="text-[11px] text-ih-fg-3">
                      {meta.hint}
                    </span>
                    <Pill tone="gen">{items.length}</Pill>
                  </div>
                  <Icon
                    name="chevD"
                    size={16}
                    className={`text-ih-fg-4 transition-transform ${collapsed ? "" : "rotate-180"}`}
                  />
                </button>
                {!collapsed && (
                  <div className="divide-y divide-ih-border">
                    {items.map(renderRow)}
                  </div>
                )}
              </Card>
            );
          })}
        </div>
      ) : (
        /* Flat filtered view — server search when query active, client-side otherwise */
        (() => {
          const isServerSearch = list.searchQuery.trim().length > 0;
          const isSearching = isServerSearch && list.searchFetcher.state !== "idle";
          const displayList = isServerSearch ? (list.serverResults as unknown as Inspection[]) : list.paginatedList;
          const displayCount = isServerSearch ? list.serverResults.length : list.filteredInspections.length;
          return (
            <Card className="overflow-hidden">
              <div className="px-4 py-2 border-b border-ih-border">
                <span className="text-[11px] font-bold text-ih-fg-3">
                  {isSearching
                    ? m.inspections_list_searching()
                    : displayCount === 1
                      ? m.inspections_list_results_one({ count: displayCount })
                      : m.inspections_list_results_other({ count: displayCount })}
                </span>
              </div>
              <div className="divide-y divide-ih-border">
                {!isSearching && displayList.map(renderRow)}
              </div>
              {isSearching && (
                <div className="py-8 text-center text-[12px] text-ih-fg-3">{m.inspections_list_searching()}</div>
              )}
              {/* Server search load-more */}
              {isServerSearch && list.serverHasMore && !isSearching && (
                <div className="p-3 border-t border-ih-border text-center">
                  <button
                    onClick={list.handleSearchLoadMore}
                    className="h-8 px-4 rounded-md text-[12px] font-bold text-ih-fg-3 hover:bg-ih-bg-muted transition-colors"
                  >
                    {m.inspections_list_load_more()}
                  </button>
                </div>
              )}
              {/* Infinite scroll for non-search flat mode */}
              {!isServerSearch && list.hasMore && <div ref={list.sentinelRef} className="h-8" />}
            </Card>
          );
        })()
      )}
    </>
  );
}
