import { Button } from "@core/shared-ui";
import { formatDollars } from "../../shared/money";
import { MoneyInput } from "../MoneyInput";
import type { CostItemView } from "../../data-source-types";
import { m } from "../../i18n";
import { THRESHOLD_CENTS, rowTotalCents } from "./cost-items-rows";

/**
 * One cost-item row (system/component/location/action/method/bucket +
 * reserve schedule + suggested remedy), split out of `CostItemsPanel`
 * when that file crossed the 400-line gate. Presentational: every edit
 * goes back up through the `onChange`/`onCommit`/`onPick`/`onRemove`
 * callbacks, so the panel keeps owning the rows and the writes.
 */
export function CostItemRow({
  item, reserveEnabled, busy, unsaved, onChange, onCommit, onPick, onRemove,
}: {
  item: CostItemView;
  reserveEnabled: boolean;
  busy: boolean;
  /** A draft the server would refuse (no system or component): not stored and not in the totals yet. */
  unsaved: boolean;
  onChange: (patch: Partial<CostItemView>) => void;
  onCommit: () => void;
  /** A value picked from a select: change and commit it together. */
  onPick: (patch: Partial<CostItemView>) => void;
  onRemove: () => void;
}) {
  const total = rowTotalCents(item);
  const underThreshold = total > 0 && total < THRESHOLD_CENTS;

  // Option labels are built in render so the message functions resolve
  // per-render (never frozen at import). The `value`s are the persisted enum
  // members and stay as-is.
  const ACTION_OPTIONS: Array<{ value: CostItemView["action"]; label: string }> = [
    { value: "repair", label: m.editor_cost_action_repair() },
    { value: "replace", label: m.editor_cost_action_replace() },
    { value: "further_study", label: m.editor_cost_action_further_study() },
  ];
  const COST_METHOD_OPTIONS: Array<{ value: CostItemView["costMethod"]; label: string }> = [
    { value: "lump_sum", label: m.editor_cost_method_lump_sum() },
    { value: "unit", label: m.editor_cost_method_unit() },
  ];
  const BUCKET_OPTIONS: Array<{ value: CostItemView["bucket"]; label: string }> = [
    { value: "immediate", label: m.editor_cost_bucket_immediate() },
    { value: "short_term", label: m.editor_cost_bucket_short_term() },
    { value: "long_term", label: m.editor_cost_bucket_long_term() },
  ];

  return (
    <li className="rounded-ih-card border border-ih-border bg-ih-bg-card p-3 space-y-2">
      <div className="grid grid-cols-12 gap-2 text-[11px]">
        <div className="col-span-6 md:col-span-3">
          <label className="block font-bold uppercase tracking-[0.1em] text-ih-fg-4 mb-0.5">{m.editor_cost_field_system()}</label>
          <input
            value={item.system}
            onChange={(e) => onChange({ system: e.target.value })}
            onBlur={onCommit}
            disabled={busy}
            placeholder={m.editor_cost_placeholder_system()}
            className="w-full px-2 h-9 rounded border border-ih-border bg-ih-bg-app text-ih-fg-1"
          />
        </div>
        <div className="col-span-6 md:col-span-3">
          <label className="block font-bold uppercase tracking-[0.1em] text-ih-fg-4 mb-0.5">{m.editor_cost_field_component()}</label>
          <input
            value={item.component}
            onChange={(e) => onChange({ component: e.target.value })}
            onBlur={onCommit}
            disabled={busy}
            placeholder={m.editor_cost_placeholder_component()}
            className="w-full px-2 h-9 rounded border border-ih-border bg-ih-bg-app text-ih-fg-1"
          />
        </div>
        <div className="col-span-6 md:col-span-3">
          <label className="block font-bold uppercase tracking-[0.1em] text-ih-fg-4 mb-0.5">{m.editor_cost_field_location()}</label>
          <input
            value={item.location ?? ""}
            onChange={(e) => onChange({ location: e.target.value })}
            onBlur={onCommit}
            disabled={busy}
            className="w-full px-2 h-9 rounded border border-ih-border bg-ih-bg-app text-ih-fg-1"
          />
        </div>
        <div className="col-span-6 md:col-span-3">
          <label className="block font-bold uppercase tracking-[0.1em] text-ih-fg-4 mb-0.5">{m.editor_cost_field_action()}</label>
          <select
            value={item.action}
            onChange={(e) => onPick({ action: e.target.value as CostItemView["action"] })}
            disabled={busy}
            className="w-full px-2 h-9 rounded border border-ih-border bg-ih-bg-app text-ih-fg-1"
          >
            {ACTION_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        </div>

        <div className="col-span-6 md:col-span-3">
          <label className="block font-bold uppercase tracking-[0.1em] text-ih-fg-4 mb-0.5">{m.editor_cost_field_cost_method()}</label>
          <select
            value={item.costMethod}
            onChange={(e) => onPick({ costMethod: e.target.value as CostItemView["costMethod"] })}
            disabled={busy}
            className="w-full px-2 h-9 rounded border border-ih-border bg-ih-bg-app text-ih-fg-1"
          >
            {COST_METHOD_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        </div>

        {item.costMethod === "unit" ? (
          <>
            <div className="col-span-4 md:col-span-2">
              <label className="block font-bold uppercase tracking-[0.1em] text-ih-fg-4 mb-0.5">{m.editor_cost_field_qty()}</label>
              <input
                type="number" min={0} inputMode="decimal"
                value={item.quantity ?? ""}
                onChange={(e) => onChange({ quantity: e.target.value === "" ? null : Number(e.target.value) })}
                onBlur={onCommit}
                disabled={busy}
                className="w-full px-2 h-9 rounded border border-ih-border bg-ih-bg-app text-ih-fg-1"
              />
            </div>
            <div className="col-span-4 md:col-span-2">
              <label className="block font-bold uppercase tracking-[0.1em] text-ih-fg-4 mb-0.5">{m.editor_cost_field_uom()}</label>
              <input
                value={item.uom ?? ""} autoCapitalize="none" autoCorrect="off" spellCheck={false}
                onChange={(e) => onChange({ uom: e.target.value || null })}
                onBlur={onCommit}
                disabled={busy}
                placeholder={m.editor_cost_placeholder_uom()}
                className="w-full px-2 h-9 rounded border border-ih-border bg-ih-bg-app text-ih-fg-1"
              />
            </div>
            <div className="col-span-4 md:col-span-2">
              <label className="block font-bold uppercase tracking-[0.1em] text-ih-fg-4 mb-0.5">{m.editor_cost_unit_cost()}</label>
              <MoneyInput
                cents={item.unitCostCents}
                onChange={(c) => onChange({ unitCostCents: c })}
                onBlur={onCommit}
                disabled={busy}
                ariaLabel={m.editor_cost_unit_cost()}
                className="w-full px-2 h-9 rounded border border-ih-border bg-ih-bg-app text-ih-fg-1"
              />
            </div>
          </>
        ) : (
          <div className="col-span-6 md:col-span-3">
            <label className="block font-bold uppercase tracking-[0.1em] text-ih-fg-4 mb-0.5">{m.editor_cost_lump_sum()}</label>
            <MoneyInput
              cents={item.lumpSumCents}
              onChange={(c) => onChange({ lumpSumCents: c })}
              onBlur={onCommit}
              disabled={busy}
              ariaLabel={m.editor_cost_lump_sum()}
              className="w-full px-2 h-9 rounded border border-ih-border bg-ih-bg-app text-ih-fg-1"
            />
          </div>
        )}

        <div className="col-span-6 md:col-span-3">
          <label className="block font-bold uppercase tracking-[0.1em] text-ih-fg-4 mb-0.5">{m.editor_cost_field_bucket()}</label>
          <select
            value={item.bucket}
            onChange={(e) => onPick({ bucket: e.target.value as CostItemView["bucket"] })}
            disabled={busy}
            className="w-full px-2 h-9 rounded border border-ih-border bg-ih-bg-app text-ih-fg-1"
          >
            {BUCKET_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        </div>

        {reserveEnabled && (
          <div className="col-span-12 rounded-md border border-ih-border bg-ih-bg-muted/40 p-2.5">
            <div className="mb-1.5 text-[10px] font-bold uppercase tracking-[0.15em] text-ih-fg-3">
              {m.editor_cost_reserve_schedule()}
            </div>
            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className="block whitespace-nowrap font-bold uppercase tracking-[0.1em] text-ih-fg-4 mb-0.5">{m.editor_cost_field_eul()}</label>
                <input
                  type="number" min={0} inputMode="numeric"
                  value={item.eul ?? ""}
                  onChange={(e) => onChange({ eul: e.target.value === "" ? null : Number(e.target.value) })}
                  onBlur={onCommit}
                  disabled={busy}
                  className="w-full px-2 h-9 rounded border border-ih-border bg-ih-bg-app text-ih-fg-1"
                />
              </div>
              <div>
                <label className="block whitespace-nowrap font-bold uppercase tracking-[0.1em] text-ih-fg-4 mb-0.5">{m.editor_cost_field_eff_age()}</label>
                <input
                  type="number" min={0} inputMode="numeric"
                  value={item.effAge ?? ""}
                  onChange={(e) => onChange({ effAge: e.target.value === "" ? null : Number(e.target.value) })}
                  onBlur={onCommit}
                  disabled={busy}
                  className="w-full px-2 h-9 rounded border border-ih-border bg-ih-bg-app text-ih-fg-1"
                />
              </div>
              <div>
                <label className="block whitespace-nowrap font-bold uppercase tracking-[0.1em] text-ih-fg-4 mb-0.5">{m.editor_cost_field_rul()}</label>
                <input
                  type="number" min={0} inputMode="numeric"
                  value={item.rul ?? ""}
                  onChange={(e) => onChange({ rul: e.target.value === "" ? null : Number(e.target.value) })}
                  onBlur={onCommit}
                  disabled={busy}
                  className="w-full px-2 h-9 rounded border border-ih-border bg-ih-bg-app text-ih-fg-1"
                />
              </div>
            </div>
          </div>
        )}

        <div className="col-span-12">
          <label className="block font-bold uppercase tracking-[0.1em] text-ih-fg-4 mb-0.5">{m.editor_cost_field_suggested_remedy()}</label>
          <input
            value={item.suggestedRemedy}
            onChange={(e) => onChange({ suggestedRemedy: e.target.value })}
            onBlur={onCommit}
            disabled={busy}
            className="w-full px-2 h-9 rounded border border-ih-border bg-ih-bg-app text-ih-fg-1"
          />
        </div>
      </div>

      {unsaved && <p data-testid="cost-row-unsaved" className="text-[12px] font-medium text-ih-bad-fg">{m.editor_cost_unsaved_draft()}</p>}
      <div className="flex items-center justify-between pt-1">
        <div className="text-[12px] tabular-nums text-ih-fg-2 font-bold">
          {formatDollars(total)}
          {underThreshold && (
            <span className="ml-2 px-1.5 py-0.5 rounded bg-ih-bg-muted text-ih-info-fg text-[11px] font-normal normal-case tracking-normal">
              {m.editor_cost_below_threshold()}
            </span>
          )}
        </div>
        <Button variant="danger-link" size="sm" pending={busy} onClick={onRemove}>
          {m.common_remove()}
        </Button>
      </div>
    </li>
  );
}
