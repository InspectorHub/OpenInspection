import { badgeUrl } from "../../../../../server/lib/media/badge-variant";
import { primaryBadgeOf } from "../../../../../server/lib/credentials/primary";
import { ReportLightbox } from "./ReportLightbox";
import { ReportRepairPanel } from "./ReportRepairPanel";
import { ReportSignatureBlock } from "./ReportSignatureBlock";
import { ReportVerificationBlock } from "./ReportVerificationBlock";
import { ReportViewDisclosure } from "./ReportViewDisclosure";
import type { ReportViewProps } from "./report-view-props";
import type { ReportItem } from "./types";

/**
 * The tail of one report half — signature block, verification block, the
 * Art. 13 delivery-view notice, the repair-request panel and the lightbox.
 * Split out of `ReportView`'s `ReportHalf` when that file crossed the
 * 400-line gate. Pure movement: the JSX below is byte-identical to the
 * block it replaces, and it takes everything it closes over as props, so
 * the half keeps owning the report-wide interactive state.
 */
export function ReportHalfTail({
  data,
  id,
  urlToken,
  tenant,
  repairPanel,
  selectedRepairList,
  onCloseRepairPanel,
  lightboxUrl,
  onCloseLightbox,
}: {
  data: ReportViewProps;
  id: string;
  urlToken: string | undefined;
  tenant: string;
  repairPanel: boolean;
  selectedRepairList: ReportItem[];
  onCloseRepairPanel: () => void;
  lightboxUrl: string | null;
  onCloseLightbox: () => void;
}) {
  return (
    <>
      {/* ── Signature block ──────────────────────────────────────────────
          The cover strip above shows EVERY badge; this has room for one, and
          `primaryBadgeOf` is where that choice is stated — first badge in the
          inspector's own order, the same list they reorder in Licenses &
          affiliations. It used to be an inline `.find()` here, which made the
          answer an accident of sort order that nobody could aim at. */}
      <ReportSignatureBlock isPublished={data.isPublished} signature={data.signature} ownerPreview={data.ownerPreview} timeZone={data.reportTimeZone} credentialBadgeUrl={badgeUrl(primaryBadgeOf(data.inspectorCredentials ?? []), "reportSignature")} />

      {/* ── Verification block ───────────────────────────────────────── */}
      <ReportVerificationBlock verification={data.verification} baseUrl={data.baseUrl} timeZone={data.reportTimeZone} />

      {/* ── Art. 13 notice for the delivery-view counter (OI #271) ──────
          Rendered on BOTH of this component's route homes, which is the point
          of putting it here rather than in either wrapper: the standalone
          report page and the inline Hub mount both increment the counter, so
          both owe the recipient the notice. Last block on the page, after the
          report's own content — it is about the page, not part of the report.
          Conditions 4 and 5 of docs/compliance/report-view-lia.md; see the
          component header before changing the copy or collapsing it. */}
      <ReportViewDisclosure
        inspectionId={id}
        token={urlToken}
        objected={data.viewTrackingObjected ?? false}
        printMode={data.printMode}
      />

      {/* Repair Request Panel */}
      {repairPanel && (
        <ReportRepairPanel
          selectedRepairList={selectedRepairList}
          onClose={onCloseRepairPanel}
          // Same href the header builds, gated on the same flag. Why it is a
          // link at all is on `builderHref` in ReportRepairPanel.
          builderHref={
            data.enableCustomerRepairExport
              ? `/repair-builder/${tenant}/${id}${urlToken ? `?token=${encodeURIComponent(urlToken)}` : ""}`
              : null
          }
        />
      )}

      <ReportLightbox url={lightboxUrl} onClose={onCloseLightbox} />
    </>
  );
}
