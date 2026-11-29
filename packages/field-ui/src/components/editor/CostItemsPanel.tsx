import { useEffect, useRef, useState } from "react";
import { Button, useActionLatch } from "@core/shared-ui";
import { formatDollars } from "../../shared/money";
import { CostExportButtons } from "../CostExportButtons";
import { useFieldDataSource } from "../../context";
import type { CostItemView } from "../../data-source-types";
import { m } from "../../i18n";
import { blankRow, hasRequiredFields, isTempId, rowTotalCents, useCostItemWrite } from "./cost-items-rows";
import { CostItemRow } from "./CostItemRow";

/**
 * Commercial PCA Phase C Task 13b — the inspection-level Cost Items editor panel (ASTM E2018 Table 1 / Opinion of
 * Cost). Presentational: `items` is fed in by the host (see `CostItemsHost.tsx`); this component owns its own row
 * edits and writes them through the data source's `costItems.save` (one call per create, update or delete).
 *
 * Row totals are re-derived here (the server's `pca-costs.ts` is not importable from the browser). A row under the
 * ASTM $3,000 "immediate repair" materiality threshold gets an inline note (advisory only, never blocks saving).
 */

export function CostItemsPanel({
  inspectionId, items, reserveEnabled,
}: {
  inspectionId: string;
  items: CostItemView[];
  reserveEnabled: boolean;
}) {
  const dataSource = useFieldDataSource();
  const submitCostItem = useCostItemWrite(inspectionId);
  const [rows, setRows] = useState<CostItemView[]>(items);
  const [saving, setSaving] = useState<Record<string, boolean>>({});
  // The last write the host refused, shown until a later write is confirmed.
  const [failure, setFailure] = useState<"save" | "remove" | null>(null);
  // Temp ids removed while their `create` was still out: the server row that lands is deleted at once (no orphan).
  const pendingRemovalRef = useRef<Set<string>>(new Set());
  // Synchronous mirrors of the guards the render state (`saving`) only shows a frame late: the ids whose
  // create / update is out, and the ids whose delete is out. Two triggers in one frame meet these, not state.
  const writingRef = useRef<Set<string>>(new Set());
  const removingRef = useRef<Set<string>>(new Set());
  // Saved rows edited again while their update was out: re-committed (latest values) once it settles, so one
  // row never has two updates racing and an older PATCH can never land after a newer one.
  const dirtyRef = useRef<Set<string>>(new Set());
  // The rows as last rendered, for commits that run after an await.
  const rowsRef = useRef(rows);
  useEffect(() => { rowsRef.current = rows; });

  const bucketTotals = { immediate: 0, short_term: 0, long_term: 0 } as Record<CostItemView["bucket"], number>;
  // A draft that is not stored yet (no system or component) is not part of the opinion of cost.
  const isDraft = (row: CostItemView) => isTempId(row.id) && !hasRequiredFields(row);
  for (const row of rows) if (!isDraft(row)) bucketTotals[row.bucket] += rowTotalCents(row);
  const grandTotalCents = bucketTotals.immediate + bucketTotals.short_term + bucketTotals.long_term;

  function patchRow(id: string, patch: Partial<CostItemView>) {
    setRows((prev) => prev.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  }

  // `patch` carries a value picked in the same event (a select): the row state has not re-rendered yet, so
  // reading the rows alone would send the value from before the pick.
  async function commitRow(id: string, patch?: Partial<CostItemView>) {
    const base = rowsRef.current.find((r) => r.id === id);
    if (!base) return;
    // A draft the server would refuse is not sent: the create goes out on the commit that completes it.
    if (isTempId(id) && !hasRequiredFields({ ...base, ...patch })) return;
    // A temp row's create must never be sent twice (a duplicate server row); a saved row's update waits its turn.
    if (writingRef.current.has(id)) {
      if (!isTempId(id)) dirtyRef.current.add(id);
      return;
    }
    writingRef.current.add(id);
    setSaving((s) => ({ ...s, [id]: true }));
    const result = await submitCostItem(isTempId(id) ? "create" : "update", { ...base, ...patch });
    writingRef.current.delete(id);
    setSaving((s) => ({ ...s, [id]: false }));
    if (pendingRemovalRef.current.delete(id)) {
      if (result.success && result.id) void submitCostItem("delete", { ...base, id: result.id });
      return;
    }
    setFailure(result.success ? null : "save");
    if (result.success && isTempId(id) && result.id) {
      setRows((prev) => prev.map((r) => (r.id === id ? { ...r, id: result.id! } : r)));
    }
    if (dirtyRef.current.delete(id)) void commitRow(id);
  }

  // Two clicks in one frame would add two draft rows before anything re-renders.
  const addLatch = useActionLatch(false);

  // A blank draft stays local: nothing is stored until its system and component are filled (see `commitRow`).
  function addRow() {
    setRows((prev) => [...prev, blankRow(prev.length)]);
  }

  async function removeRow(id: string) {
    // Two presses in one frame remove (and delete) the row once.
    if (removingRef.current.has(id)) return;
    removingRef.current.add(id);
    const index = rows.findIndex((r) => r.id === id);
    const row = rows[index];
    setFailure(null);
    setRows((prev) => prev.filter((r) => r.id !== id));
    if (isTempId(id)) {
      // Still-pending create for this row — queue the eventual delete
      // instead of silently dropping it (the zombie-row case: skipping the
      // delete here because "it's still temp" would otherwise leave the
      // server row created moments later with no local reference to it).
      if (writingRef.current.has(id)) pendingRemovalRef.current.add(id);
      removingRef.current.delete(id);
      return;
    }
    if (!row) {
      removingRef.current.delete(id);
      return;
    }
    const result = await submitCostItem("delete", row);
    removingRef.current.delete(id);
    if (result.success) return;
    // Not confirmed: the row is still on the server, so it comes back where it was.
    setRows((prev) => (prev.some((r) => r.id === id) ? prev : [...prev.slice(0, Math.max(index, 0)), row, ...prev.slice(Math.max(index, 0))]));
    setFailure("remove");
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-[13px] font-bold uppercase tracking-widest text-ih-fg-3">{m.editor_cost_items_title()}</h2>
        <div className="flex items-center gap-3">
          {/* Export the current Opinion of Cost — only once a line exists (empty exports are just a
              header row) and only if the host has a download (`urls.costExport` is optional). */}
          {rows.length > 0 && dataSource.urls.costExport && (
            <CostExportButtons hrefFor={(format) => dataSource.urls.costExport?.(inspectionId, format) ?? ""} variant="panel" />
          )}
          <Button variant="link" size="sm" onClick={() => addLatch(addRow)}>
            {m.editor_cost_add_item()}
          </Button>
        </div>
      </div>

      {failure && <p role="alert" className="text-[12px] font-medium text-ih-bad-fg">{failure === "save" ? m.editor_cost_save_failed() : m.editor_cost_remove_failed()}</p>}

      <div className="rounded-ih-card border border-ih-border bg-ih-bg-card p-3">
        {rows.length > 0 && (
          <div className="grid grid-cols-3 gap-3 text-[12px] mb-2 pb-2 border-b border-ih-border">
            <div>
              <div className="text-ih-fg-3 uppercase tracking-wide text-[10px] font-bold">{m.editor_cost_total_immediate()}</div>
              <div className="tabular-nums text-ih-fg-1 font-bold">{formatDollars(bucketTotals.immediate)}</div>
            </div>
            <div>
              <div className="text-ih-fg-3 uppercase tracking-wide text-[10px] font-bold">{m.editor_cost_total_short_term()}</div>
              <div className="tabular-nums text-ih-fg-1 font-bold">{formatDollars(bucketTotals.short_term)}</div>
            </div>
            <div>
              <div className="text-ih-fg-3 uppercase tracking-wide text-[10px] font-bold">{m.editor_cost_total_long_term()}</div>
              <div className="tabular-nums text-ih-fg-1 font-bold">{formatDollars(bucketTotals.long_term)}</div>
            </div>
          </div>
        )}
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-bold uppercase tracking-wide text-ih-fg-3">{m.editor_cost_running_total()}</span>
          <span className="tabular-nums text-ih-fg-1 font-bold text-[14px]">{formatDollars(grandTotalCents)}</span>
        </div>
      </div>

      {rows.length === 0 ? (
        <p className="text-[12px] text-ih-fg-3">{m.editor_cost_empty()}</p>
      ) : (
        <ul className="space-y-3">
          {rows.map((row) => (
            <CostItemRow
              key={row.id}
              item={row}
              reserveEnabled={reserveEnabled}
              busy={!!saving[row.id]}
              unsaved={isDraft(row)}
              onChange={(patch) => patchRow(row.id, patch)}
              onCommit={() => commitRow(row.id)}
              onPick={(patch) => { patchRow(row.id, patch); void commitRow(row.id, patch); }}
              onRemove={() => removeRow(row.id)}
            />
          ))}
        </ul>
      )}
    </div>
  );
}
