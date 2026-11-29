/**
 * Document-review checklist for the Compliance (Full PCA) editor panel.
 *
 * Split out of `CompliancePanel.tsx` (file-size cap). Exported for that
 * panel only.
 */

import { useState } from "react";
import { Button } from "@core/shared-ui";
import { isIgnored, useFieldCommand, useFieldDataSource } from "../../context";
import type { DocumentReviewItemView } from "../../data-source-types";
import { m } from "../../i18n";

/* ------------------------------------------------------------------ */
/* Document review checklist (c)                                     */
/* ------------------------------------------------------------------ */

function DocReviewRow({ inspectionId, item }: { inspectionId: string; item: DocumentReviewItemView }) {
  // One guard PER ROW (own component instance) — toggling one document's
  // checkbox must never drop another row's in-flight notes save.
  // #106 - one guard per ROW: toggling one document must not contend with
  // another's in-flight save. Every control in the row is `disabled={busy}`.
  const { run, busy } = useFieldCommand(inspectionId);
  const [local, setLocal] = useState(item);

  const submitPatch = (next: DocumentReviewItemView) => {
    setLocal(next);
    void run({
      type: "compliance",
      op: "doc-review",
      documentKey: next.documentKey,
      requested: next.requested,
      received: next.received,
      reviewed: next.reviewed,
      na: next.na,
      notes: next.notes,
    });
  };

  return (
    <li className="rounded border border-ih-border bg-ih-bg-card p-2.5 space-y-1.5" data-testid={`doc-review-${item.documentKey}`}>
      <div className="text-[12px] font-bold text-ih-fg-2">{local.label}</div>
      <div className="flex flex-wrap gap-3 text-[11px] text-ih-fg-3">
        <label className="flex items-center gap-1">
          <input
            type="checkbox"
            checked={local.requested}
            disabled={busy}
            onChange={(e) => submitPatch({ ...local, requested: e.target.checked })}
          />
          {m.editor_compliance_doc_requested()}
        </label>
        <label className="flex items-center gap-1">
          <input
            type="checkbox"
            checked={local.received}
            disabled={busy}
            onChange={(e) => submitPatch({ ...local, received: e.target.checked })}
          />
          {m.editor_compliance_received()}
        </label>
        <label className="flex items-center gap-1">
          <input
            type="checkbox"
            checked={local.reviewed}
            disabled={busy}
            onChange={(e) => submitPatch({ ...local, reviewed: e.target.checked })}
          />
          {m.editor_compliance_doc_reviewed()}
        </label>
        <label className="flex items-center gap-1">
          <input
            type="checkbox"
            checked={local.na}
            disabled={busy}
            onChange={(e) => submitPatch({ ...local, na: e.target.checked })}
          />
          {m.editor_compliance_doc_na()}
        </label>
      </div>
      <textarea
        rows={2}
        placeholder={m.editor_compliance_notes()}
        value={local.notes ?? ""}
        disabled={busy}
        onChange={(e) => setLocal((l) => ({ ...l, notes: e.target.value }))}
        onBlur={() => submitPatch(local)}
        className="w-full rounded border border-ih-border bg-ih-bg-app p-1.5 text-[12px] text-ih-fg-1"
      />
    </li>
  );
}

export function DocReviewSection({ inspectionId, items }: { inspectionId: string; items: DocumentReviewItemView[] }) {
  const dataSource = useFieldDataSource();
  // Seeding the standard checklist is its own mutation type/guard too.
  // #106 - seeding creates the whole standard checklist server-side; twice
  // would create it twice.
  const { run, busy: seeding } = useFieldCommand(inspectionId);

  // Seeding creates rows server-side but this section renders `items`
  // straight from loader props — without a reload the checklist stays
  // empty after a successful seed. Same pattern as SignoffRoleCard.
  const seed = async () => {
    const answer = await run({ type: "compliance", op: "doc-review-seed" });
    if (!isIgnored(answer) && answer.ok) dataSource.reload();
  };

  return (
    <div className="space-y-2" data-testid="doc-review-section">
      {items.length === 0 ? (
        <div className="flex items-center justify-between">
          <p className="text-[12px] text-ih-fg-3">{m.editor_compliance_no_docs()}</p>
          <Button
            variant="link"
            size="sm"
            pending={seeding}
            onClick={() => void seed()}
          >
            {seeding ? m.common_loading() : m.editor_compliance_load_checklist()}
          </Button>
        </div>
      ) : (
        <ul className="space-y-2">
          {items.map((item) => (
            <DocReviewRow key={item.documentKey} inspectionId={inspectionId} item={item} />
          ))}
        </ul>
      )}
    </div>
  );
}
