import type { CompliancePanelData } from "../../data-source-types";
import { m } from "../../i18n";
import { SignoffRoleCard } from "./ComplianceSignoff";
import { PsqPanel } from "./CompliancePsq";
import { DocReviewSection } from "./ComplianceDocReview";
import { RelianceSection } from "./ComplianceReliance";

/**
 * Commercial PCA Phase M Task 10 — the "Compliance (Full PCA)" editor panel.
 * Rendered ONLY when the inspection's reportTier === 'full_pca' (see the
 * gate in inspection-edit.tsx); light_commercial and residential inspections
 * never mount this panel.
 *
 * Every mutation type gets its OWN `useFieldCommand` instance (signoff per role,
 * remove-signoff per role, PSQ responses, PSQ status, doc-review per item) —
 * one shared guard would drop an unrelated write that arrives while another is
 * in flight (see the B-17 notes-vs-rating bug this project already hit once).
 * Every write is a `compliance` (or `save-pca-narrative`) command of the data
 * source — never a raw client fetch to /api/...; the host's action then calls
 * the Task 6 compliance API.
 *
 * The editor's POSTs skip revalidation (see inspection-edit.tsx's
 * `shouldRevalidate`), so every sub-section keeps its own local optimistic
 * copy of the server row(s) it owns rather than re-reading stale loader data
 * after a write. Sign-off (add/remove) and the doc-review seed have no local
 * optimistic copy — they render straight off `data` (loader props) — so those
 * three call `dataSource.reload()` on an accepted write. PSQ and per-row
 * doc-review keep local state and stay reload-free.
 */


/* ------------------------------------------------------------------ */
/* Conformance preview (d)                                            */
/* ------------------------------------------------------------------ */

function ConformancePreview({ data }: { data: CompliancePanelData }) {
  const reviewerSigned = data.reportSignoffs.some((r) => r.role === "pcr_reviewer");
  const psqOk = data.psq?.status === "received" || data.psq?.status === "declined";
  const docReviewStarted = data.documentReview.length > 0;
  const conforms = data.conformance.conforms;

  return (
    <div className="rounded-ih-card border border-ih-border bg-ih-bg-card p-3 space-y-2" data-testid="conformance-preview">
      <div className="flex items-center justify-between">
        <span className="text-[12px] font-bold text-ih-fg-2">{m.editor_compliance_conformance_heading({ standard: data.conformance.standard })}</span>
        <span className={`ih-pill ${conforms ? "ih-pill--sat" : "ih-pill--defect"}`}>
          {conforms ? m.editor_compliance_conforms() : m.editor_compliance_does_not_conform()}
        </span>
      </div>
      <ul className="text-[11px] text-ih-fg-3 space-y-0.5">
        <li>{reviewerSigned ? "✓" : "—"} {m.editor_compliance_check_pcr()}</li>
        <li>{psqOk ? "✓" : "—"} {m.editor_compliance_check_psq()}</li>
        <li>{docReviewStarted ? "✓" : "—"} {m.editor_compliance_check_doc_review()}</li>
      </ul>
    </div>
  );
}


/* ------------------------------------------------------------------ */
/* Panel                                                              */
/* ------------------------------------------------------------------ */

export function CompliancePanel({ inspectionId, data }: { inspectionId: string; data: CompliancePanelData }) {
  const fieldObserver = data.reportSignoffs.find((r) => r.role === "field_observer") ?? null;
  const pcrReviewer = data.reportSignoffs.find((r) => r.role === "pcr_reviewer") ?? null;

  return (
    <div className="space-y-5" data-testid="compliance-panel" data-inspection-id={inspectionId}>
      <h2 className="text-sm font-semibold text-ih-fg-2">{m.editor_compliance_panel_heading()}</h2>

      <ConformancePreview data={data} />

      <section className="space-y-2">
        <h3 className="text-[11px] font-bold uppercase tracking-widest text-ih-fg-3">{m.editor_compliance_dual_signoff()}</h3>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <SignoffRoleCard inspectionId={inspectionId} role="field_observer" existing={fieldObserver} />
          <SignoffRoleCard inspectionId={inspectionId} role="pcr_reviewer" existing={pcrReviewer} />
        </div>
      </section>

      <section className="space-y-2">
        <h3 className="text-[11px] font-bold uppercase tracking-widest text-ih-fg-3">{m.editor_compliance_psq_heading()}</h3>
        <PsqPanel inspectionId={inspectionId} psq={data.psq} />
      </section>

      <section className="space-y-2">
        <h3 className="text-[11px] font-bold uppercase tracking-widest text-ih-fg-3">{m.editor_compliance_doc_review_heading()}</h3>
        <DocReviewSection inspectionId={inspectionId} items={data.documentReview} />
      </section>

      <RelianceSection inspectionId={inspectionId} relianceText={data.relianceText} />
    </div>
  );
}
