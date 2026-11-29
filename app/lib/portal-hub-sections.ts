// Per-section Hub data loading (Step 4 of the portal-inspection loader):
// always fetch the cheap overview first, then lazily fetch ONLY the active
// section's payload. Extracted verbatim from
// ~/routes/public/portal-inspection (this file sits on the size ratchet).
// Behavior-preserving: bodies are byte-identical moves apart from the
// mechanical `ctxToken` → `token` parameter rename.

import type { LoadContext } from "~/lib/load-context";
import { getCloudflareEnv } from "~/lib/load-context";
import type { DocumentItem } from "~/components/DocumentsSection";
import type { ReportLoaderResult } from "~/components/portal/sections/ReportView";
import type { LoaderResult as RepairLoaderResult } from "~/components/portal/sections/RepairBuilderSection";
import type { HubSection } from "~/components/portal/ClientPortalHub";
import {
    loadReportSection,
    loadProgressSection,
    loadRepairSection,
    loadInvoiceSection,
    loadAgreementSection,
    type ProgressLoaderResult,
    type InvoiceLoaderResult,
    type AgreementLoaderResult,
} from "~/lib/section-loaders";
import {
    loadNotificationsSection,
    type NotificationsLoaderResult,
} from "~/lib/portal-notification-preferences";

export interface HubSectionData {
    documents: DocumentItem[] | null;
    report: ReportLoaderResult | null;
    progress: ProgressLoaderResult | null;
    repair: RepairLoaderResult | null;
    invoice: InvoiceLoaderResult | null;
    agreement: AgreementLoaderResult | null;
    notifications: NotificationsLoaderResult | null;
}

/** Lazily fetch ONLY the active Hub section's data (decision C). */
export async function loadHubSectionData(
    context: LoadContext,
    request: Request,
    opts: {
        tenant: string;
        inspectionId: string;
        section: HubSection;
        /** Persistent per-inspection token (or the URL ?token). */
        token: string;
        signerToken: string | null;
        cookieForApi: string;
    },
): Promise<HubSectionData> {
  const { tenant, inspectionId, section, token, signerToken, cookieForApi } = opts;
  let documents: DocumentItem[] | null = null;
  let report: ReportLoaderResult | null = null;
  let progress: ProgressLoaderResult | null = null;
  let repair: RepairLoaderResult | null = null;
  let invoice: InvoiceLoaderResult | null = null;
  let agreement: AgreementLoaderResult | null = null;
  let notifications: NotificationsLoaderResult | null = null;

  if (section === "notifications") {
    // Not about the inspection at all — the reader arrived from the bell, and
    // the setting covers everything this company sends them.
    notifications = await loadNotificationsSection(context, tenant, cookieForApi);
  } else if (section === "documents") {
    // Client documents (unified portal section ⑦) — fetch using the SAME cookie
    // value used for the overview call. Best-effort: a non-OK response → empty.
    documents = [];
    try {
      const apiWorker = getCloudflareEnv(context).API_WORKER;
      const docsRes = await (apiWorker?.fetch ?? fetch)(
        new Request(`https://internal/api/public/inspections/${inspectionId}/documents`, {
          headers: { cookie: cookieForApi },
        }),
      );
      if (docsRes.ok) {
        documents = (((await docsRes.json()) as { data?: DocumentItem[] }).data ?? []) as DocumentItem[];
      }
    } catch {
      // Best-effort: fail open to empty list
    }
  } else if (section === "report") {
    report = await loadReportSection(context, request, tenant, inspectionId, token);
  } else if (section === "progress") {
    // Portal-session-authed (membership-checked) — forward the same cookie the
    // overview call uses.
    progress = await loadProgressSection(context, tenant, inspectionId, cookieForApi);
  } else if (section === "repair") {
    repair = await loadRepairSection(context, tenant, inspectionId, token);
  } else if (section === "payment") {
    // IA-34 — the invoice + pay-intent endpoints now require a live
    // client/co_client grant, so the pay flow travels with the same
    // per-inspection token every other Hub section uses.
    invoice = await loadInvoiceSection(context, inspectionId, token, cookieForApi);
  } else if (section === "agreement") {
    // Uses the recipient's OWN email-matched signer token (from the overview).
    agreement = await loadAgreementSection(context, signerToken);
  }
  return { documents, report, progress, repair, invoice, agreement, notifications };
}
