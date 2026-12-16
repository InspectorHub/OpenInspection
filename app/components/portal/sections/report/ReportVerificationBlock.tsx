/**
 * <ReportVerificationBlock> — the "Verified Document" panel (QR + verify URL +
 * integrity hash) shown for published, signed reports.
 *
 * Extracted from <ReportView>'s former inline IIFE. Behavior-preserving: the
 * markup is byte-identical and the show/url/hash derivation still flows through
 * the pure `verificationBlockModel` helper.
 *
 * gate -- ds — only `ih-*` design tokens; raw Tailwind colors are forbidden.
 */
import { verificationBlockModel, formatUnixSeconds } from "~/lib/report-helpers";
import { m } from "~/paraglide/messages";
import { qrToSvg } from "../../../../../server/lib/qr";
import type { ReportVerification } from "./types";

export interface ReportVerificationBlockProps {
  verification: ReportVerification | null;
  baseUrl: string;
  /** Tenant timezone (IANA) that anchors report times. Defaults to UTC. */
  timeZone?: string;
}

export function ReportVerificationBlock({ verification, baseUrl, timeZone = "UTC" }: ReportVerificationBlockProps) {
  const vb = verificationBlockModel({ verification }, baseUrl);
  if (!vb.show) return null;
  let qrSvg: string | null = null;
  try {
    qrSvg = qrToSvg(vb.verifyUrl, { margin: 1, width: 120 });
  } catch {
    // Decorative. A QR that will not build is simply not shown.
  }
  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 mb-8">
      <div className="border border-ih-border rounded-xl p-6 bg-ih-bg-card">
        <div className="text-[10px] font-bold uppercase tracking-widest text-ih-fg-3 mb-4">
          {m.pca_verification_title()}
        </div>
        <div className="flex flex-col sm:flex-row items-start gap-6">
          {qrSvg && (
            <div
              className="shrink-0 border border-ih-border rounded-lg overflow-hidden"
              // biome-ignore lint/security/noDangerouslySetInnerHtml: server-generated SVG from qrToSvg — no user input
              dangerouslySetInnerHTML={{ __html: qrSvg }}
            />
          )}
          <div className="text-sm space-y-1.5">
            <div className="font-semibold text-ih-fg-1">
              {m.pca_verification_published({ version: vb.versionNumber })}
              <span className="text-ih-fg-4 font-normal"> · {formatUnixSeconds(vb.publishedAt, timeZone)}</span>
            </div>
            <div>
              <span className="text-[10px] font-bold uppercase tracking-widest text-ih-fg-3 mr-2">{m.pca_verification_verify_at()}</span>
              <a
                href={vb.verifyUrl}
                className="text-ih-primary-text underline text-xs break-all"
                target="_blank"
                rel="noreferrer"
              >
                {vb.verifyUrl}
              </a>
            </div>
            <div className="text-xs text-ih-fg-3 font-mono">
              {m.pca_verification_integrity_hash({ hash: vb.shortHash })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
