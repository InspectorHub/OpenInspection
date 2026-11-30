/**
 * Reliance & Limitations section for the Compliance (Full PCA) editor panel.
 *
 * Split out of `CompliancePanel.tsx` (file-size cap). Exported for that
 * panel only.
 */

import { useRef, useState } from "react";
import { isIgnored, useFieldCommand } from "../../context";
import type { RelianceText } from "../../data-source-types";
import { m } from "../../i18n";

/* ------------------------------------------------------------------ */
/* Reliance & Limitations (M10)                                       */
/* ------------------------------------------------------------------ */

function relianceFields(): { key: keyof RelianceText; label: string }[] {
  return [
    { key: "userReliance", label: m.editor_compliance_reliance_userReliance() },
    { key: "pointInTime", label: m.editor_compliance_reliance_pointInTime() },
    { key: "siteSpecific", label: m.editor_compliance_reliance_siteSpecific() },
  ];
}

// One guard PER reliance clause — the three clauses save independently, so a
// save of one must never drop another's in-flight PATCH. This is the file-wide
// own-guard rule (see the header comment + the B-17 notes-vs-rating bug this
// project already hit): a single guard shared across the three would drop
// the second field's save when it blurs while the first is still in flight.
function RelianceFieldRow({
  inspectionId,
  fieldKey,
  label,
  initial,
}: {
  inspectionId: string;
  fieldKey: keyof RelianceText;
  label: string;
  initial: string;
}) {
  // #106 - one guard per FIELD (this is one component instance per field), which
  // is what keeps the guard from refusing the next field's blur. The textarea is
  // `disabled={busy}` for the round trip.
  const { run, busy } = useFieldCommand(inspectionId);
  const [value, setValue] = useState(initial);
  // Last value we actually persisted — lets us skip a no-op save when a field
  // is blurred without an edit (e.g. tabbing through just to read it), which
  // would otherwise write a redundant PATCH + pca_narrative.update audit entry
  // on every pass. POSTs skip revalidation, so the local copy is the optimistic
  // source of truth like PsqPanel / DocReviewRow.
  const savedRef = useRef(initial);

  const commit = async () => {
    if (value === savedRef.current) return;
    const answer = await run({ type: "save-pca-narrative", key: fieldKey, value });
    // Record the value as saved only for a call the guard accepted, or a
    // refused blur would be remembered as persisted and never retried.
    if (isIgnored(answer)) return;
    savedRef.current = value;
  };

  return (
    <label className="block">
      <span className="mb-1 block text-[11px] font-medium text-ih-fg-3">{label}</span>
      <textarea
        rows={2}
        value={value}
        disabled={busy}
        onChange={(e) => setValue(e.target.value)}
        onBlur={() => void commit()}
        className="w-full rounded border border-ih-border bg-ih-bg-app p-2 text-[16px] text-ih-fg-1"
      />
    </label>
  );
}

export function RelianceSection({ inspectionId, relianceText }: { inspectionId: string; relianceText: RelianceText }) {
  return (
    <section className="space-y-1.5" data-testid="reliance-section">
      <h3 className="text-[11px] font-bold uppercase tracking-widest text-ih-fg-3">{m.editor_compliance_reliance_heading()}</h3>
      <div className="space-y-2">
        {relianceFields().map((f) => (
          <RelianceFieldRow key={f.key} inspectionId={inspectionId} fieldKey={f.key} label={f.label} initial={relianceText[f.key]} />
        ))}
      </div>
      <p className="text-[11px] text-ih-fg-3 italic">
        {m.editor_compliance_reliance_note()}
      </p>
    </section>
  );
}
